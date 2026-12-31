"""Review possible missing spaces without rewriting identifiers in the OCR."""

import re
from collections import Counter
from itertools import pairwise
from statistics import median

from fidelity import _TERM
from ocr_geometry import _pixels, source_region

_LABEL = re.compile(r"([A-Za-z]{3,30})([0-9]{3,8})")


def _gap(gray, threshold, letters, digits):
    """Find a single pronounced gap, allowing fused or broken letter strokes."""
    ink = gray.point([255] * threshold + [0] * (256 - threshold))
    bounds = ink.getbbox()
    if not bounds:
        return None
    left, top, right, bottom = bounds
    if bottom - top < 18 or not 0.45 * ink.height <= bottom - top < ink.height:
        return None
    spans = [m.span() for m in re.finditer(b"\x01+", bytes(ink.getprojection()[0]))]
    if not digits + 0.55 * letters <= len(spans) <= 2 * (letters + digits):
        return None
    gaps = [c - b for (_, b), (c, _) in pairwise(spans)]
    width = max(gaps)
    split = gaps.index(width) + 1
    gaps.remove(width)
    if width < max(8, 1.33 * max(gaps), 2.4 * median(gaps)):
        return None
    center = (spans[split][0] + spans[split - 1][1]) / 2
    if abs((right - center) / (right - left) - digits / (letters + digits)) > 0.11:
        return None
    return ink, spans, split, center, width


def _word_gap(frame, letters, digits):
    gray = frame.convert("L")
    # At higher contrast a thin stroke may fragment. Require individual digit
    # shapes on the more inclusive mask, and the same clear gap on both.
    first = _gap(gray, 165, letters, digits)
    if not first:
        return False
    ink, spans, split, center, width = first
    if len(spans) - split != digits or split > letters:
        return False
    centers = [(a + b) / 2 for a, b in spans]
    pitch = median(b - a for a, b in pairwise(centers[split:]))
    if width < 0.46 * pitch or centers[split] - centers[split - 1] < 1.12 * pitch:
        # A narrow or sloping character can leave a large gap in a fixed pitch ID.
        return False
    boxes = [ink.crop((a, 0, b, ink.height)).getbbox() for a, b in spans]
    prefix, suffix = boxes[:split], boxes[split:]
    base = median(b for _, _, _, b in suffix)
    height = median(b - t for _, t, _, b in suffix)
    tolerance = max(2, 0.07 * height)
    if height < 17 or any(
        abs(b - base) > tolerance or abs(b - t - height) > tolerance
        for _, t, _, b in suffix
    ):
        return False
    # Skip tilted lines, dissimilar sizes, superscripts and column gutters.
    if (
        abs(base - prefix[0][3]) > tolerance
        or abs(base - median(b for _, _, _, b in prefix)) > tolerance
        or not 0.8 * height <= base - min(t for _, t, _, _ in prefix) <= 1.23 * height
    ):
        return False
    second = _gap(gray, 125, letters, digits)
    if not second:
        return False
    _, _, _, x, other = second
    return abs(center - x) <= 2 and all(
        0.35 * height <= gap <= 1.4 * height for gap in (width, other)
    )


def _tight_suffix(frame):
    """Require a tall final stroke separated by less than a typical word gap."""
    gray = frame.convert("L")
    for threshold in (125, 165):
        ink = gray.point([255] * threshold + [0] * (256 - threshold))
        spans = [m.span() for m in re.finditer(b"\x01+", bytes(ink.getprojection()[0]))]
        if len(spans) < 3:
            return False
        a, b = spans[-1]
        _, top, _, bottom = ink.crop((a, 0, b, ink.height)).getbbox()
        height = bottom - top
        if (
            height < 20
            or not 0.12 * height <= b - a <= 0.68 * height
            or a - spans[-2][1] > round(height * 0.16)
            or abs(ink.getbbox()[1] - top) > height * 0.12
        ):
            return False
    return True


def flag_spacing(image, layout, text, checks):
    """A possible extra space before a letter needs independent OCR evidence."""
    flag_missing_space(image, layout, text, checks)
    candidates = [
        r
        for r in layout
        if r.get("possibleOne") is True
        and re.fullmatch(r"[A-Za-z]{3,40} [Il]", r["text"])
    ]
    if not candidates:
        return
    seen = Counter(r["text"] for r in layout)
    lines = Counter(line.strip() for line in text.splitlines())
    flagged = {c["text"] for c in checks}
    for row in candidates[:16]:
        line = row["text"]
        if (
            lines[line] != 1
            or seen[line] != 1
            or flagged.intersection([line, *line.split()])
        ):
            continue
        bounds = _pixels(row, image.size)
        if not bounds:
            continue
        l, t, r, b = bounds
        if not 20 <= b - t <= 256 or not b - t < r - l <= 2048:
            continue
        if _tight_suffix(image.crop(bounds)):
            item = {"text": line, "reason": "letterOrOne"}
            source_region(item, bounds, image.size)
            checks.append(item)


def flag_missing_space(image, layout, text, checks):
    """Only flag a standalone row that can be highlighted unambiguously."""
    if not any(_LABEL.fullmatch(row["text"]) for row in layout):
        return
    flagged = {c["text"] for c in checks}
    lines = set(text.splitlines())
    counts = Counter(_TERM.findall(text))
    seen = Counter(token for row in layout for token in _TERM.findall(row["text"]))
    budget = 32
    for row in layout:
        token = row["text"]
        match = _LABEL.fullmatch(token)
        if (
            not match
            or token in flagged
            or token not in lines
            or seen[token] != 1
            or counts[token] != 1
        ):
            continue
        rect = _pixels(row, image.size)
        if not rect:
            continue
        l, t, r, b = rect
        if not 18 <= b - t <= 256 or not 2 * (b - t) <= r - l <= 2048:
            continue
        if _word_gap(image.crop(rect), len(match[1]), len(match[2])):
            checks.append(
                {"text": token, "reason": "missingSpace", "evidence": "wordGap"}
            )
        budget -= 1
        if not budget:
            break
