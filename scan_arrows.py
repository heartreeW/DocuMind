"""Restore isolated vertical arrows and flag horizontal glyphs for manual review."""

import re
from collections import Counter
from itertools import pairwise
from unicodedata import east_asian_width

import numpy as np


def _points_down(ink):
    """A continuous straight shaft and two wings narrowing towards its tip."""
    h, w = ink.shape
    left = ink.argmax(axis=1)
    right = w - 1 - ink[:, ::-1].argmax(axis=1)
    stem = h // 2
    a, b = int(left[:stem].min()), int(right[:stem].max())
    if (
        b - a + 1 > w * 0.33
        or abs(a + b - w + 1) > 1
        or min(a, w - 1 - b) < 2
        or not ink[:, a : b + 1].any(axis=1).all()
    ):
        return False
    # The widest pixels must appear together, followed by a sloped edge
    # on both sides. Reject T bars, plus signs, check marks and lone stems.
    shoulders = np.flatnonzero((left < a) | (right > b))
    if not shoulders.size:
        return False
    # A thick diagonal may start one stroke-width before its widest row.
    start = int((right - left).argmax())
    if start - shoulders[0] > b - a + 1:
        return False
    depth = h - start
    if not max(3, w * 0.34) <= depth <= w * 0.9:
        return False
    l, r = left[start:], right[start:]
    step = 2 if w >= 7 else 1
    return (
        l[0] <= 1
        and r[0] >= w - 2
        and abs(l[0] + r[0] - w + 1) <= 1
        and np.all(l[:-1] < (w - 1) / 2)
        and np.all(r[:-1] > (w - 1) / 2)
        and l[-1] >= a - 1
        and r[-1] <= b + 1
        and l[-1] > l[0]
        and r[-1] < r[0]
        and np.all(np.abs(l + r - (w - 1)) <= 1)
        and np.all((np.diff(l) >= 0) & (np.diff(l) <= step))
        and np.all((np.diff(r) <= 0) & (np.diff(r) >= -step))
    )


def _between(gray, above, below):
    h, w = gray.shape
    top, bottom = h * above["y"], h * below["y"]
    gap = bottom - top
    y1, y2 = round(top + gap * 0.24), round(bottom - gap * 0.24)
    # Require empty space above, below and to both sides across the page.
    # Looking at the full strip also excludes sidebars, branches and grids.
    band = gray[y1:y2] < 190
    rows = np.flatnonzero(band.any(axis=1))
    if not max(10, gap * 0.17) <= rows.size <= gap * 0.45:
        return None
    if rows[0] == 0 or rows[-1] == len(band) - 1 or rows[-1] - rows[0] + 1 != rows.size:
        return None
    cols = np.flatnonzero(band.any(axis=0))
    width = cols[-1] - cols[0] + 1
    if len(cols) != width or not max(5, rows.size * 0.28) <= width <= rows.size * 0.95:
        return None
    ink = band[rows[0] : rows[-1] + 1, cols[0] : cols[-1] + 1]
    arrow = "↓" if _points_down(ink) else "↑" if _points_down(ink[::-1]) else None
    if not arrow:
        return None
    # The glyph must share *both* text centers or *both* left margins.
    # Estimate the visible lines independently of OCR word widths.
    x = (cols[0] + cols[-1]) / 2
    centered = aligned = True
    for box in (above, below):
        y = h * box["y"]
        line = gray[max(0, round(y - gap * 0.17)) : round(y + gap * 0.17)] < 190
        content = np.flatnonzero(line.any(axis=0))
        if len(content) < width * 1.5:
            return None
        left, right = content[0], content[-1]
        center = (left + right) / 2
        if abs(center - box["x"] * w) > max(0.1 * gap, (right - left) * 0.08):
            return None
        centered &= abs(x - center) <= gap * 0.12
        aligned &= left - 1 <= x <= left + gap * 0.18
    return arrow if centered or aligned else None


def restore_arrows(image, boxes, markdown):
    """Insert a stand-alone glyph line without rewriting any existing text."""
    if (
        not 2 <= len(boxes) <= 1500
        or min(image.size) < 60
        or image.width * image.height > 12_000_000
        or any(
            not isinstance(box, dict)
            or not isinstance(box.get("text"), str)
            or any(
                not isinstance(box.get(k), (int, float)) or not 0 <= box[k] <= 1
                for k in ("x", "y")
            )
            for box in boxes
        )
    ):
        return markdown, 0
    lines = markdown.splitlines(keepends=True)
    keys = [line.strip() for line in lines]
    counts = Counter(keys)
    locations = {}
    fence = None
    for i, key in enumerate(keys):
        if key.startswith(("```", "~~~")):
            if fence is None:
                fence = key[:3]
            elif key.startswith(fence):
                fence = None
        elif (
            not fence
            and 2 <= len(key) <= 240
            and counts[key] == 1
            and not key.startswith(("#", ">", "!["))
            and not lines[i].startswith(("    ", "\t"))
            and not any(c in key for c in "|↑↓↕⇓⇑")
            and any(c.isalpha() for c in key)
        ):
            locations[key] = i
    ordered = sorted(boxes, key=lambda b: b["y"])
    counts = Counter(box["text"].strip() for box in ordered)
    gray = None
    added = 0
    for i, (above, below) in enumerate(pairwise(ordered)):
        a, b = above["text"].strip(), below["text"].strip()
        row = locations.get(a)
        gap = below["y"] - above["y"]
        if (
            row is None
            or locations.get(b) != row + 1
            or counts[a] != 1
            or counts[b] != 1
            or gap * image.height < 24
            or (i and above["y"] - ordered[i - 1]["y"] < gap * 0.35)
            or (i + 2 < len(ordered) and ordered[i + 2]["y"] - below["y"] < gap * 0.35)
        ):
            continue
        if gray is None:
            gray = np.asarray(image.convert("L"))
        arrow = _between(gray, above, below)
        if arrow:
            newline = "\r\n" if lines[row].endswith("\r\n") else lines[row][-1]
            suffix = "  " if lines[row].endswith("  " + newline) else ""
            lines[row] += arrow + suffix + newline
            added += 1
    return "".join(lines), added


def printed_arrow(image):
    """Return (symbol, relative center) for a single separated horizontal glyph.

    Sample several ink levels because a thin shaft can be much lighter than
    the tip. A vote is evidence about shape, never authority to edit text.
    """
    gray = np.asarray(image.convert("L"))
    if min(gray.shape) < 5:
        return None
    bg = float(np.median(gray))
    if bg < 165:
        return None
    votes = Counter()
    for drop in (9, 13, 17, 21, 28, 36, 48, 56, 68, 72, 80, 100):
        ink = gray < bg - drop
        runs = np.flatnonzero(np.diff(np.r_[0, ink.any(axis=0), 0])).reshape(-1, 2)
        for index in range(1, len(runs) - 1):
            a, b = runs[index]
            if b - a < 7 or min(a - runs[index - 1, 1], runs[index + 1, 0] - b) < 3:
                continue
            mark = ink[:, a:b]
            ys = np.flatnonzero(mark.any(axis=1))
            mark = mark[ys[0] : ys[-1] + 1]
            h, w = mark.shape
            if h < 5 or not 1.25 <= w / h <= 3.25 or not mark.any(axis=1).all():
                continue
            for arrow, view in (("→", mark.T), ("←", mark[:, ::-1].T)):
                if _points_down(view):
                    votes[arrow, int((a + b) // 8)] += 1
    hits = [
        (arrow, (bucket * 4 + 2) / image.width)
        for (arrow, bucket), count in votes.items()
        if count >= 3
    ]
    return hits[0] if len(hits) == 1 else None


def _dash_proposal(line, arrow, center):
    """A spaced dash between two labels, near the printed arrow.

    Keep negative values, ranges, hyphenated names, and the Chinese numeral
    一 out of suggested edits, even if there is also an arrow in this line.
    """
    if any(c.isnumeric() for c in line) or sum(line.count(c) for c in "-–—−") != 1:
        return None
    match = re.search(r"[–—-]", line)
    if not match:
        return None
    left, right = line[: match.start()], line[match.end() :]
    if not (left.endswith(" ") or right.startswith(" ")):
        return None
    if not all(
        side.strip() and side.strip()[0].isalpha() and side.strip()[-1].isalpha()
        for side in (left, right)
    ):
        return None

    def width(s):
        return sum(2 if east_asian_width(c) in "WF" else 1 for c in s)

    if abs(center - (width(left) + 0.5) / width(line)) > 0.09:
        return None
    return (
        left
        + ("" if left.endswith(" ") else " ")
        + arrow
        + ("" if right.startswith(" ") else " ")
        + right
    )


def inline_checks(image, layout, markdown, checks):
    """Attach row evidence to a unique unchanged OCR line, never the PDF text layer."""
    from ocr_geometry import _pixels, source_region

    if not layout or len(layout) > 1500 or image.width * image.height > 12_000_000:
        return []
    texts = Counter(b["text"].strip() for b in layout)
    counts = Counter(line.strip() for line in markdown.splitlines())
    candidates = []
    fence = None
    for raw in markdown.splitlines():
        line = raw.strip()
        if line.startswith(("```", "~~~")):
            if not fence:
                fence = line[:3]
            elif line.startswith(fence):
                fence = None
            continue
        if (
            fence
            or not 3 <= len(line) <= 100
            or len(line.encode("utf-16-le")) > 340
            or raw.startswith(("    ", "\t"))
            or line.startswith(("#", ">", "- ", "* "))
            or texts[line] != 1
            or counts[line] != 1
            or any(c in line for c in "→←↔⇒⇐↑↓|[]`<>")
            or not any(c.isalpha() for c in line)
            or not any(c in line for c in " -–—一")
        ):
            continue
        candidates.append(line)
    # Prefer lookalikes, then possible missing glyphs. Bound work on dense pages.
    candidates.sort(key=lambda line: not any(c in line for c in "-–—一"))
    rows = {b["text"].strip(): b for b in layout}
    result = []
    budget = 800_000
    for line in candidates[:64]:
        bounds = _pixels(rows[line], image.size)
        if not bounds:
            continue
        l, t, r, b = bounds
        if not 8 <= b - t <= 160 or not 2 * (b - t) <= r - l <= 2300:
            continue
        budget -= (r - l) * (b - t)
        if budget < 0:
            break
        if any(c["text"] in line for c in checks):
            continue
        pad = min(round(image.width * 0.004), round((b - t) * 0.3))
        crop = (
            max(0, l - pad),
            max(0, t - pad // 3),
            min(image.width, r + pad),
            min(image.height, b + pad // 3),
        )
        arrow = printed_arrow(image.crop(crop))
        if not arrow:
            continue
        symbol, center = arrow
        check = {"text": line, "reason": "inlineArrow", "arrow": symbol}
        proposal = _dash_proposal(line, symbol, center)
        if proposal:
            check["suggestion"] = proposal
        source_region(check, bounds, image.size)
        if "region" in check:
            result.append(check)
    return result
