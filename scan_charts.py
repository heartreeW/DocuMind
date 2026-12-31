"""Locate printed labels on ruled vertical bar charts. Never infer a value."""

import re
from itertools import pairwise
from statistics import median

import numpy as np


def _runs(mask):
    """Return half-open extents for contiguous positive values."""
    edges = np.flatnonzero(np.diff(mask, prepend=False, append=False))
    return [(int(a), int(b)) for a, b in edges.reshape(-1, 2)]


def _plots(gray):
    """Look for regular, long, thin horizontal rules on a light background."""
    h, w = gray.shape
    ink = gray < 240
    # Wide bars may occupy most of the lower plot. Rules still have a
    # sharp peak relative to neighboring scan lines between those bars.
    coverage = ink.mean(axis=1)
    offset = max(8, int(h * 0.006) + 2)
    adjacent = np.maximum(np.roll(coverage, offset), np.roll(coverage, -offset))
    bands = _runs((coverage > 0.4) & (coverage - adjacent > 0.1))
    if len(bands) > 250:
        return
    rules = []
    for top, bottom in bands:
        if bottom - top > max(6, h * 0.006):
            continue
        y = (top + bottom - 1) // 2
        segments = _runs(ink[y])
        if not segments:
            continue
        left, right = max(segments, key=lambda b: b[1] - b[0])
        if right - left >= max(140, w * 0.4):
            rules.append((y, left, right))
    for i, (y, left, right) in enumerate(rules[:-2]):
        step = rules[i + 1][0] - y
        if not 18 <= step <= (right - left) * 0.35:
            continue
        ticks = [y]
        for yy, l, r in rules[i + 1 : i + 13]:
            if abs(yy - ticks[-1] - step) > max(2, step * 0.09) or max(
                abs(l - left), abs(r - right)
            ) > max(4, (right - left) * 0.015):
                break
            ticks.append(yy)
        if len(ticks) >= 3:
            yield left, right, ticks, step


def _bars(plot, step):
    """Require separated, solid columns of similar widths on a common baseline."""
    h, w = plot.shape
    strip = max(4, round(step * 0.16))
    offset = max(3, round(step * 0.08))
    solid = plot < 190
    segments = _runs(solid[-offset - strip : -offset].mean(axis=0) > 0.8)
    bars = [(a, b) for a, b in segments if b - a >= max(9, 0.025 * w)]
    if not 3 <= len(bars) <= 12:
        return []
    widths = [b - a for a, b in bars]
    width = median(widths)
    centers = [(a + b) // 2 for a, b in bars]
    gaps = [b - a for a, b in pairwise(centers)]
    if (
        min(widths) < max(widths) * 0.78
        or min(gaps) < max(gaps) * 0.8
        or min(gaps) < width * 1.35
        or centers[-1] - centers[0] < w * 0.4
        or bars[0][0] < 3
        or bars[-1][1] > w - 3
    ):
        return []
    tops = []
    for a, b in bars:
        margin = max(2, (b - a) // 5)
        filled = solid[:, a + margin : b - margin].mean(axis=1) > 0.9
        blank = np.flatnonzero(~filled[:-offset])
        if not len(blank):
            return []
        top = int(blank[-1]) + 1
        if h - top < max(10, step * 0.3):
            return []
        tops.append(top)
    if max(tops) - min(tops) < step * 0.5 or h - min(tops) < 0.4 * h:
        return []
    return list(zip(centers, tops))


def _label(gray, rect, boxes, kind):
    """Tight crop of real, isolated text. Reject borders, empty slots and blobs."""
    left, top, right, bottom = (round(c) for c in rect)
    h, w = gray.shape
    if not 0 <= left < right <= w or not 0 <= top < bottom <= h:
        return None
    window = gray[top:bottom, left:right]
    ink = window < 198
    ys, xs = ink.nonzero()
    if not len(xs):
        return None
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    width, height = x1 - x0, y1 - y0
    if (
        x0 < 1
        or y0 < 1
        or x1 >= window.shape[1]
        or y1 >= window.shape[0]
        or height < 5
        or not 0.26 * height <= width <= 5 * height
        or not 0.08 <= len(xs) / (width * height) <= 0.82
        or not ink[y0:y1].any(axis=1).all()
    ):
        return None
    x = left + (x0 + x1) / 2
    y = top + (y0 + y1) / 2
    matches = [
        (i, box["text"])
        for i, box in enumerate(boxes)
        if abs(box["x"] * w - x) <= max(width / 2, height * 0.65)
        and abs(box["y"] * h - y) <= max(4, height * 0.7)
    ]
    if len(matches) > 1:
        return None
    index, text = matches[0] if matches else (None, "")
    if len(text) > 12 or (
        text and not re.search(r"\d", text) and not re.fullmatch(r"[。OoIl|.,]+", text)
    ):
        return None
    return {
        "bounds": (left + x0 - 1, top + y0 - 1, left + x1 + 1, top + y1 + 1),
        "text": text,
        "index": index,
        "kind": kind,
        "x": x / w,
        "y": y / h,
    }


def chart_regions(image, boxes):
    """Return candidate ink bounds, never numbers derived from bar heights.

    OCR centers in boxes and in the returned records are normalized to the
    image. Bounds are pixel coordinates for PIL crop, index is None for
    previously undetected labels. Only process one clear graph per image.
    """
    if (
        min(image.size) < 100
        or image.width * image.height > 12_000_000
        or len(boxes) > 1500
    ):
        return []
    gray = np.asarray(image.convert("L"))
    for left, right, ticks, step in _plots(gray):
        bars = _bars(gray[ticks[0] : ticks[-1], left:right], step)
        if not bars:
            continue
        axis = []
        for y in ticks:
            area = (
                max(0, left - 2.4 * step),
                y - 0.37 * step,
                left - 2,
                y + 0.37 * step,
            )
            label = _label(gray, area, boxes, "axis")
            if label and abs(label["y"] * image.height - y) < step * 0.15:
                axis.append(label)
        if len(axis) < 3:
            continue
        sizes = [label["bounds"][3] - label["bounds"][1] - 2 for label in axis]
        font = median(sizes)
        ends = [label["bounds"][2] for label in axis]
        if min(sizes) < 0.6 * max(sizes) or max(ends) - min(ends) > font * 0.65:
            continue
        labels = []
        for cx, top in bars:
            cx += left
            top += ticks[0]
            area = (cx - 3 * font, top - 2.6 * font, cx + 3 * font, top)
            label = _label(gray, area, boxes, "bar")
            if label and abs(label["x"] * image.width - cx) < font * 0.7:
                labels.append(label)
        return axis + labels
    return []
