"""Restore only isolated vertical arrow glyphs between two verified OCR lines."""

from collections import Counter
from itertools import pairwise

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
