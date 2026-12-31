"""Source-language checks. Never feed OCR text into instructions."""

import re
from collections import Counter
from unicodedata import normalize
from uuid import uuid4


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


def prefer_rescan(layer, reading):
    """Require a substantial, corroborated gain before replacing an OCR layer."""
    if not reading.strip() or wrong_language(layer, reading):
        return False
    # Even one lost or reordered digit may be a date or a clause number.
    # An iterator preserves order and consumes each occurrence only once.
    fresh_amounts = iter(amounts(reading))
    if any(value not in fresh_amounts for value in amounts(layer)):
        return False
    # Even a very short layer may contain only the page title. Keep all of
    # its text intact when accepting a longer reading in that case.
    original = " ".join(layer.split())
    fresh = " ".join(reading.split())
    if original and fresh.count(original) > 1:
        return False
    if Counter(line for _, line in _repetitions(reading)) - Counter(
        line for _, line in _repetitions(layer)
    ):
        return False
    if len(original) >= 4 and len(fresh) >= 2 * len(original) and original in fresh:
        return True
    old, new = tokens(layer), tokens(reading)
    remaining = iter(new)
    return (
        len(old) >= 8
        and len(new) >= 2 * len(old)
        and sum(word.isalpha() for word in set(old)) >= 4
        and all(word in remaining for word in old)
    )


# Keep signs, scale, units and the order of values. A grouping comma is
# equivalent only in an unambiguous thousands group.
_AMOUNT = re.compile(
    r"(?:(?:<=|>=|[<>≤≥≈≠±])[ \t]*)?"
    r"(?:[+\-−][ \t]*)?(?:(?:USD|EUR|GBP|CNY|JPY|RMB|[$¥€£])[ \t]*(?:[+\-−][ \t]*)?)?"
    r"(?:\d{1,3}(?:\.\d{3})+,\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)"
    r"(?:[eE][+\-]?\d+)?"
    r"(?:[ \t]?(?:%|‰|万元|亿元|萬元|億元|元|美元|分钟|分鐘|小时|小時|千克|公斤|毫升|公里|°[CF]|[$¥€£]|"
    r"(?:km|kg|mg|ml|GB|MB|USD|EUR|GBP|JPY|CNY|RMB|mm|cm|ms|kWh|mL|MHz|kHz|Hz|m|g|s|h|L)(?![a-zA-Z])))?"
)
# Only flag letter/digit mixtures with numerical context. Never correct an ID.
_SUSPECT = re.compile(
    r"(?<![A-Za-z0-9])(?:"
    r"(?:2[0Oo]|[1lI]9)[\dOolISB]{2}(?=年|[-/]\d{1,2}\b)|"
    r"[+-]?[\dOolI]+(?:[.,][\dOolI]+)*(?:[%‰]|(?![a-zA-Z0-9])))"
)
_MISSING = re.compile(r"\ufffd+")
_ISOLATED = re.compile(r"^[^\S\r\n]*([A-Za-zΑ-ωА-я])[^\S\r\n]*$", re.MULTILINE)
_TERM = re.compile(r"[A-Za-z][A-Za-z0-9]*(?:[._+-][A-Za-z0-9]+)*")
# An embedded zero in a lowercase word or a letter before a zero-led
# numeric suffix can be intentional. Flag the whole token without guessing.
_MIXED_CODE = re.compile(r"[a-z]0[a-z]|[a-z][lI]0[0-9]{1,5}$")


def code_alternative(line):
    """One lookalike in one token. This is a hypothesis, never an edit."""
    candidates = []
    for word in _TERM.finditer(line):
        if not word[0].isalnum():
            continue
        for match in _MIXED_CODE.finditer(word[0]):
            index = word.start() + match.start() + 1
            letter = "o" if line[index] == "0" else "1"
            candidates.append((word, index, letter))
    if len(candidates) == 1:
        return candidates[0]
    return None


def _value(match):
    value = re.sub(r"\s", "", match.group()).replace("<=", "≤").replace(">=", "≥")
    if re.search(r"\d,\d{3}(?:[.,]|\D|$)", value) and not re.search(
        r"\d\.\d+,|(?<!\d)0,", value
    ):
        value = value.replace(",", "")
    return value


def amounts(text):
    text = normalize("NFKC", text).replace("−", "-")
    result = []
    for match in _AMOUNT.finditer(text):
        value = _value(match)
        # Parentheses can signify a loss in financial statements.
        if (
            match.start()
            and text[match.start() - 1] == "("
            and text[match.end() : match.end() + 1] == ")"
        ):
            value = "(" + value + ")"
        result.append(value)
    return result


def _repetitions(text):
    """Return just the second and subsequent identical prose lines."""
    previous = ""
    for match in re.finditer(r"(?m)^[^\n]*", text):
        # Markdown assembly adds two spaces before hard line breaks.
        line = match[0].rstrip(" ")
        if (
            previous == line
            and 12 <= len(line) <= 160
            and "|" not in line
            and "\t" not in line
            and "\r" not in line
            and sum(ch.isalpha() for ch in line) >= 8
        ):
            yield match.start(), line
        previous = line


def review_fragments(text, layout=None):
    """Flag possible OCR artifacts without changing potentially valid labels."""
    fragments = {}
    cjk = bool(script(text))
    for line in text.splitlines():
        line = line.strip()
        if cjk and _ISOLATED.fullmatch(line):
            fragments[line] = "isolatedLetter"
        for match in _SUSPECT.finditer(line):
            value = match.group()
            if (
                any(ch.isdigit() for ch in value)
                and any(ch in "OolISB" for ch in value)
                and (
                    sum(ch.isdigit() for ch in value) >= 2
                    or any(c in value for c in ".,%‰")
                )
            ):
                fragments[value] = "ambiguousNumber"
        for word in _TERM.findall(line):
            if word in {"Al", "A1"} or re.search(r"[a-z][l1]t[A-Z]", word):
                fragments[word] = "ambiguousLetter"
            elif (
                word.isalnum()
                and word not in fragments
                and (
                    _MIXED_CODE.search(word)
                    # Multiple lookalikes have no unique proposed replacement.
                    or re.fullmatch(r"[A-Za-z]{2,40}[lI]0[lI]", word)
                )
            ):
                fragments[word] = "ambiguousCode"
        for match in _MISSING.finditer(line):
            fragments[match[0]] = "missingGlyph"
    for _, line in _repetitions(text):
        if not any(
            m[0] in fragments
            for pattern in (_SUSPECT, _MISSING, _TERM)
            for m in pattern.finditer(line)
        ):
            fragments.setdefault(line, "duplicateLine")
    findings = {
        word: {"text": word, "reason": reason} for word, reason in fragments.items()
    }
    if layout and "ambiguousCode" in fragments.values():
        # A position marked in two different reads cannot safely share a hint.
        # Only offer the exact same hypothesis verified for this unique token.
        counts = Counter(_TERM.findall(text))
        for row in layout:
            evidence = row.get("codeEvidence")
            if evidence not in ("matchingGlyph", "repeatReading"):
                continue
            alternate = code_alternative(row["text"])
            if not alternate:
                continue
            word, index, char = alternate
            token = word[0]
            if counts[token] != 1 or fragments.get(token) != "ambiguousCode":
                continue
            pos = index - word.start()
            findings[token].update(
                suggestion=token[:pos] + char + token[pos + 1 :],
                evidence=evidence,
            )
    return list(findings.values())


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

    # A single dropped negation or duplicated clause can be critical even when
    # the two readings otherwise overlap. Normalize grouping, not wording.
    def words(text):
        return tokens(_AMOUNT.sub(_value, normalize("NFKC", text).replace("−", "-")))

    a, b = words(source), words(answer)
    if a != b and Counter(a) == Counter(b):
        reasons.append("order")
    if not reasons and (a != b or not answer.strip()):
        reasons.append("wording")
    return reasons


def unfaithful(source, answer):
    return bool(differences(source, answer))


def alternative(text, reason):
    """Offer a candidate only. Names, IDs and even numbers can be intentional."""
    if reason == "ambiguousNumber":
        return text.translate(str.maketrans("OolISB", "001158"))
    if reason == "ambiguousLetter":
        if text in {"Al", "A1"}:
            return "AI"
        return re.sub(r"(?<=[a-z])[l1](?=t[A-Z])", "I", text)
    return ""


class OcrMarks:
    """Track OCR positions across page joins, translated labels and Office embeds.

    Insert temporary unique tokens only within the generated OCR fragments.
    Replacing them after assembly avoids finding a lookalike in native prose.
    The UI uses UTF-16 offsets in the original, LF-normalized Markdown.
    """

    def __init__(self):
        self.prefix = uuid4().hex
        self.entries = []

    def mark(self, text, checks):
        if not checks:
            return text
        by_text = {check["text"]: check for check in checks}

        matches = []
        row_reasons = ("inlineArrow", "letterOrOne")
        if any(c["reason"] in row_reasons for c in checks):
            # Bind a suggestion only to the entire local row. Native prose
            # and matching substrings inside other lines must remain intact.
            cursor = 0
            for raw in text.splitlines(keepends=True):
                line = raw.strip()
                check = by_text.get(line)
                if check and check["reason"] in row_reasons:
                    start = cursor + len(raw) - len(raw.lstrip())
                    matches.append((start, start + len(line), check))
                cursor += len(raw)
        for start, line in _repetitions(text):
            check = by_text.get(line)
            if check and check["reason"] == "duplicateLine":
                matches.append((start, start + len(line), check))
        for matcher, reasons in (
            (_MISSING, ("missingGlyph",)),
            (_SUSPECT, ("ambiguousNumber",)),
            (_TERM, ("ambiguousLetter", "ambiguousCode", "missingSpace")),
            (_ISOLATED, ("isolatedLetter",)),
        ):
            for match in matcher.finditer(text):
                part = 1 if matcher is _ISOLATED else 0
                check = by_text.get(match[part])
                if check and check["reason"] in reasons:
                    matches.append((*match.span(part), check))
        result = []
        cursor = 0
        for start, end, check in sorted(matches, key=lambda m: m[0]):
            if len(self.entries) >= 5000:
                break
            if start < cursor:
                continue
            result.extend((text[cursor:start], f"{self.prefix}{len(self.entries)};"))
            self.entries.append(check)
            cursor = end
        result.append(text[cursor:])
        return "".join(result)

    def resolve(self, text):
        if not self.entries:
            return text
        chunks = []
        cursor = offset = 0
        for match in re.finditer(self.prefix + r"(\d+);", text):
            check = self.entries[int(match[1])]
            part = text[cursor : match.start()]
            chunks.extend((part, check["text"]))
            offset += len(part.encode("utf-16-le")) // 2
            check.setdefault("offsets", []).append(offset)
            suggestion = alternative(check["text"], check["reason"])
            if suggestion and suggestion != check["text"]:
                check["suggestion"] = suggestion
            offset += len(check["text"].encode("utf-16-le")) // 2
            cursor = match.end()
        chunks.append(text[cursor:])
        return "".join(chunks)
