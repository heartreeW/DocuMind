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

        def key(row):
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


def unfaithful(source, answer):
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
