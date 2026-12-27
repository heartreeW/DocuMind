"""Source-language checks. Never feed OCR text into instructions."""

import re
from collections import Counter
from unicodedata import normalize


def reading_order(rows):
    """Group numbered columns only when a row of increasing step markers exists."""
    for first in rows:
        if not re.fullmatch("0?1", first["text"]):
            continue
        markers = sorted(
            (
                x
                for x in rows
                if abs(x["y"] - first["y"]) < 0.025
                and re.fullmatch(r"\d{1,2}", x["text"])
            ),
            key=lambda x: x["x"],
        )
        if len(markers) < 3 or [int(m["text"]) for m in markers] != list(
            range(1, len(markers) + 1)
        ):
            continue
        if markers[-1]["x"] - markers[0]["x"] < 0.45:
            continue

        def key(row, first=first, markers=markers):
            if row["y"] < first["y"] - 0.025:
                return (-1, row["y"], row["x"])
            col = min(
                range(len(markers)), key=lambda i: abs(row["x"] - markers[i]["x"])
            )
            return (col, row["y"], row["x"])

        rows = sorted(rows, key=key)
        break
    return "\n".join(row["text"] for row in rows)


def tokens(text):
    return re.findall(
        r"[一-鿿ぁ-ヿ가-힣]|[^\W_一-鿿ぁ-ヿ가-힣]+", normalize("NFKC", text).casefold()
    )


def script(text):
    for pattern, name in [
        (r"[ぁ-ヿ]", "Japanese"),
        (r"[가-힣]", "Korean"),
        (r"[一-鿿]", "Chinese"),
    ]:
        if len(re.findall(pattern, text)) >= 4:
            return name
    return ""


def wrong_language(source, answer):
    lang = script(source)
    if lang:
        return script(answer) != lang or (
            len(re.findall(r"[a-zA-Z]{3,}", answer)) > 20
            and len(re.findall(r"[一-鿿ぁ-ヿ가-힣]", answer)) < len(answer) * 0.08
        )
    return False


def _low_overlap(source, answer):
    if not answer.strip() or wrong_language(source, answer):
        return True
    if re.match(
        r"(?i)^(?:the|this) (?:image|picture|diagram) (?:shows|presents|depicts|illustrates|provides)",
        answer.strip(),
    ) and not source.lower().startswith(answer[:15].lower()):
        return True
    a, b = Counter(tokens(source)), Counter(tokens(answer))
    if a.total() < 8:
        return False
    common = (a & b).total()
    return common < 0.55 * a.total() or common < 0.55 * b.total()


# Keep signs, scale, units and the order of values. A grouping comma is
# equivalent only in an unambiguous thousands group.
_AMOUNT = re.compile(
    r"(?:(?:USD|EUR|GBP|CNY|JPY|RMB|[$¥€£])\s*)?[+\-−]?"
    r"(?:\d{1,3}(?:\.\d{3})+,\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)"
    r"(?:[eE][+\-]?\d+)?"
    r"(?:[ \t]?(?:%|‰|万元|亿元|元|美元|分钟|小时|千克|公斤|毫升|公里|°[CF]|[$¥€£]|"
    r"(?:km|kg|mg|ml|GB|MB|USD|EUR|GBP|JPY|CNY|RMB|mm|cm|ms|kWh|mL|MHz|kHz|Hz|m|g|s|h|L)(?![a-zA-Z])))?"
)
# Only flag letter/digit mixtures with numerical context. Never correct an ID.
_SUSPECT = re.compile(
    r"(?<![A-Za-z0-9])[+-]?[\dOolI]+(?:[.,][\dOolI]+)*(?:[%‰]|(?![a-zA-Z0-9]))"
)
_TERM = re.compile(r"[A-Za-z][A-Za-z0-9]*(?:[._+-][A-Za-z0-9]+)*")


def amounts(text):
    text = normalize("NFKC", text).replace("−", "-")
    result = []
    for match in _AMOUNT.finditer(text):
        value = re.sub(r"\s", "", match.group())
        if re.search(r"\d,\d{3}(?:[.,]|\D|$)", value) and not re.search(
            r"\d\.\d+,", value
        ):
            value = value.replace(",", "")
        result.append(value)
    return result


def review_fragments(text):
    """Flag possible OCR artifacts without changing potentially valid labels."""
    fragments = {}
    cjk = bool(script(text))
    for line in text.splitlines():
        line = line.strip()
        if cjk and re.fullmatch("[A-Za-zΑ-ωА-я]", line):
            fragments[line] = "isolatedLetter"
        for match in _SUSPECT.finditer(line):
            value = match.group()
            if (
                any(ch.isdigit() for ch in value)
                and any(ch in "OolI" for ch in value)
                and (
                    sum(ch.isdigit() for ch in value) >= 2
                    or any(c in value for c in ".,%‰")
                )
            ):
                fragments[value] = "ambiguousNumber"
        for word in _TERM.findall(line):
            if word in {"Al", "A1"} or re.search(r"[a-z][Il1][a-z]+[A-Z]", word):
                fragments[word] = "ambiguousLetter"
    return [{"text": word, "reason": reason} for word, reason in fragments.items()]


def differences(source, answer):
    """Compare OCR readings. A mismatch identifies a review task, not ground truth."""
    if not source.strip():
        return ["no_reference"]
    if wrong_language(source, answer):
        return ["language"]
    reasons = []
    if amounts(source) != amounts(answer):
        reasons.append("numbers")

    def terms(text):
        return [
            s
            for s in _TERM.findall(normalize("NFKC", text))
            if len(s) > 1 and any(ch.isupper() for ch in s)
        ]

    if terms(source) != terms(answer):
        reasons.append("terms")
    a, b = tokens(source), tokens(answer)
    if a != b and Counter(a) == Counter(b):
        reasons.append("order")
    if not reasons and _low_overlap(source, answer):
        reasons.append("wording")
    return reasons


def unfaithful(source, answer):
    return bool(differences(source, answer))
