"""Recover ruled OCR tables from pixels. Never infer separators from whitespace."""

import re
from bisect import bisect_right
from dataclasses import dataclass
from itertools import pairwise

import numpy as np


def _bands(mask):
    pos = np.flatnonzero(mask)
    return [
        (int(b[0]), int(b[-1]))
        for b in np.split(pos, np.flatnonzero(np.diff(pos) > 1) + 1)
        if b.size
    ]


def _runs(ys):
    """At least three adjacent rows. Do not extrapolate past actual rules."""
    i = 0
    while i + 3 < len(ys):
        pitch = ys[i + 1] - ys[i]
        if pitch < 18:
            i += 1
            continue
        j = i + 1
        while j + 1 < len(ys) and abs(ys[j + 1] - ys[j] - pitch) <= max(
            3, pitch * 0.09
        ):
            j += 1
        if 3 <= j - i <= 64:
            yield ys[i : j + 1]
        i = j


def _grids(gray):
    h, w = gray.shape
    for threshold in (225, 244):
        ink = gray < threshold
        bands = _bands(ink.mean(axis=1) > 0.55)
        if len(bands) < 3 or len(bands) > 140:
            continue
        ys = []
        filled = set()
        for a, b in bands:
            if b - a <= max(6, h * 0.004):
                ys.append((a + b) // 2)
            elif b - a >= 16:
                # Light lettering on a solid header strip.
                ys.extend([a, b])
                filled.add(a)
        for edges in _runs(ys):
            if any(y in filled for y in edges[1:]):
                continue
            dark = edges[0] in filled
            start = edges[1] if dark else edges[0]
            cols = _bands(ink[start + 4 : edges[-1] - 3].mean(axis=0) > 0.93)
            if not 4 <= len(cols) <= 21 or any(
                b - a > max(6, w * 0.006) for a, b in cols
            ):
                continue
            xs = [(a + b) // 2 for a, b in cols]
            if min(np.diff(xs)) < max(24, w * 0.035) or xs[-1] - xs[0] < 0.55 * w:
                continue
            if any(
                ink[max(0, y - 2) : y + 3, a:b].mean(axis=1).max() < 0.92
                for y in edges
                for a, b in pairwise(xs)
            ):
                continue
            if any(
                ink[a + 3 : b - 2, max(0, x - 1) : x + 2].mean(axis=0).max() < 0.92
                for a, b in pairwise(edges[int(dark) :])
                for x in xs
            ):
                continue
            # A partial vertical divider can mean a merged header. Never
            # silently collapse its two data columns into one.
            if any(
                ink[a + 4 : b - 3, l + 5 : r - 4].mean(axis=0).max() > 0.92
                for a, b in pairwise(edges[int(dark) :])
                for l, r in pairwise(xs)
            ):
                continue
            yield xs, edges


def _occupied(cell):
    # Check contrast against the cell's own background (including inverted
    # headers). Blank cells still have to survive with their exact position.
    bg = int(np.median(cell[::3, ::3]))
    return bool(np.count_nonzero((cell < bg - 45) | (cell > bg + 45)) >= 5)


def _compatible(original, revised):
    """A second read may recover letters, never change punctuation or amounts."""

    def numbers(row):
        return [n for s in row for n in re.findall(r"[+−-]?\d+(?:[.,:/]\d+)*%?", s)]

    if numbers(original) != numbers(revised):
        return False
    a = "".join(s.strip("|").strip() for s in original)
    b = "".join(revised)
    if not a.strip():
        return False
    a = "".join(a.split())
    b = "".join(b.split())
    if a == b:
        return True
    if re.sub("[一-鿿ぁ-ゖァ-ヺ]", "", a) != re.sub("[一-鿿ぁ-ゖァ-ヺ]", "", b):
        return False
    it = iter(b)
    return all(c in it for c in a)


def _cells(gray, boxes, xs, ys, reread):
    h, w = gray.shape
    lines = [[] for _ in ys[1:]]
    for box in boxes:
        x, y = box["x"] * w, box["y"] * h
        if not ys[0] <= y <= ys[-1]:
            continue
        r = bisect_right(ys, y) - 1
        if not xs[0] < x < xs[-1] or min(abs(y - t) for t in ys) < 0.12 * (
            ys[1] - ys[0]
        ):
            return None
        lines[r].append((x, box["text"]))
    result = []
    retries = 0
    for i, (top, btm) in enumerate(pairwise(ys)):
        row = [""] * (len(xs) - 1)
        entries = sorted(lines[i])
        occupied = [
            _occupied(gray[top + 5 : btm - 4, l + 5 : r - 4]) for l, r in pairwise(xs)
        ]
        if not entries or not any(occupied) or (not i and not all(occupied)):
            return None
        retry = False
        for x, value in entries:
            c = bisect_right(xs, x) - 1
            if row[c] or min(abs(x - t) for t in xs) < 0.06 * (xs[c + 1] - xs[c]):
                retry = True
            row[c] = value.strip()
        if retry or list(map(bool, row)) != occupied:
            # Vision often fuses adjacent cells. Re-read the row's nonblank
            # cells at their original boundaries rather than splitting on spaces.
            if reread is None or retries + sum(occupied) > 24:
                return None
            retries += sum(occupied)
            for c, (l, r) in enumerate(pairwise(xs)):
                row[c] = ""
                if occupied[c]:
                    val = reread((l + 2, top + 2, r - 1, btm - 1))
                    if not val or not val.strip() or len(val.splitlines()) != 1:
                        return None
                    row[c] = val.strip()
            if not _compatible([s for _, s in entries], row):
                return None
        if any("\n" in s or "\r" in s for s in row):
            return None
        result.append(row)
    if not any(re.search(r"[^\W\d_]", s) for s in result[0]):
        return None
    return result, retries


def _panels(gray, stop):
    """Find a strip of separate, equally sized panels, each with a centered badge."""
    h, w = gray.shape
    mask = gray[:stop] < 250
    for top, bottom in _bands(mask.mean(axis=1) > 0.57):
        height = bottom - top
        if not max(60, h * 0.035) <= height <= h * 0.22:
            continue
        frames = _bands(mask[top:bottom].mean(axis=0) > 0.8)
        frames = [(l, r) for l, r in frames if r - l >= w * 0.1]
        if not 3 <= len(frames) <= 6:
            continue
        widths = [r - l for l, r in frames]
        if max(widths) > min(widths) * 1.1 or min(widths) < height:
            continue
        if any(
            l2 - r < 5
            or l2 - r > min(widths) * 0.2
            or mask[top:bottom, r + 2 : l2 - 1].mean() > 0.06
            for (_, r), (l2, _) in pairwise(frames)
        ):
            continue

        # Dark centered badge above two lines, with margins on each side.
        def badge(l, r, top=top, height=height):
            center = (l + r) // 2
            strip = gray[top + height // 8 : top + height * 2 // 5, l + 6 : r - 5] < 185
            x = center - l - 6
            return (
                strip[:, x - height // 9 : x + height // 9].mean() > 0.45
                and strip[:, : x - height // 3].mean() < 0.05
                and strip[:, x + height // 3 :].mean() < 0.05
            )

        if all(badge(l, r) for l, r in frames):
            return top, bottom, frames
    return None


def _panel_lines(gray, stop, boxes, read_band):
    """Fill only missing positions supported by two different local crops."""
    geometry = _panels(gray, stop)
    if not geometry:
        return None
    top, bottom, frames = geometry
    h, w = gray.shape
    height = bottom - top

    def slots(rows, start, end):
        found = {}
        for b in rows:
            x, y = b["x"] * w, start + b["y"] * (end - start)
            if not top <= y <= bottom:
                continue
            col = next(
                (
                    i
                    for i, (l, r) in enumerate(frames)
                    if l < x < r and abs(x - (l + r) / 2) < (r - l) * 0.12
                ),
                None,
            )
            if col is None:
                return {}
            dy = (y - top) / height
            if 0.09 < dy < 0.43:
                line = 0
            elif 0.55 < dy < 0.795:
                line = 1
            elif 0.795 < dy < 0.97:
                line = 2
            else:
                return {}
            key = (col, line)
            if key in found or len(b["text"]) > (5 if not line else 55):
                return {}
            found[key] = b["text"]
        return found

    found = slots(boxes, 0, h)
    if len(found) < len(frames) or not any(j == 0 for _, j in found):
        return None
    n = len(frames) * 3
    added = 0
    if len(found) < n:
        near = (max(0, top - height), min(h, bottom + 10))
        tight = (max(0, top - 6), min(h, bottom + 6))
        a = slots(read_band(*near), *near)
        b = slots(read_band(*tight), *tight)
        for key, value in a.items():
            if key not in found and b.get(key) == value and value.isalpha():
                found[key] = value
                added += 1
    if len(found) != n:
        return None
    pre = [b["text"] for b in boxes if b["y"] * h < top]
    post = [b["text"] for b in boxes if bottom < b["y"] * h < stop]
    return pre + [found[k] for k in sorted(found)] + post, added


def _markdown(row):
    return (
        "| "
        + " | ".join(s.replace("\\", "\\\\").replace("|", "\\|") for s in row)
        + " |"
    )


@dataclass
class ScanTable:
    cells: list
    before: list
    after: list
    retries: int
    region: list
    recovered: int = 0

    def details(self):
        return {
            "recovered": self.recovered,
            "rows": len(self.cells),
            "columns": len(self.cells[0]),
            "reread": self.retries,
            "region": self.region,
            "header": _markdown(self.cells[0]),
        }

    def markdown(self):
        header, *body = self.cells
        lines = [
            _markdown(header),
            _markdown(["---"] * len(header)),
            *map(_markdown, body),
        ]
        return "\n\n".join(
            s
            for s in (
                "  \n".join(self.before),
                "\n".join(lines),
                "  \n".join(self.after),
            )
            if s
        )

    def text(self):
        return "\n".join(
            [*self.before, *("\t".join(row) for row in self.cells), *self.after]
        )


def ruled_table(image, boxes, reread=None, read_band=None):
    if (
        not 3 <= len(boxes) <= 1500
        or min(image.size) < 80
        or image.width * image.height > 12_000_000
    ):
        return None
    gray = np.asarray(image.convert("L"))
    for xs, ys in _grids(gray):
        table = _cells(gray, boxes, xs, ys, reread)
        if table is None:
            return None
        cells, retries = table
        before = [b["text"] for b in boxes if b["y"] * image.height < ys[0]]
        after = [b["text"] for b in boxes if b["y"] * image.height > ys[-1]]
        x0, y0 = max(0, xs[0] - 5), max(0, ys[0] - 5)
        width = min(image.width, xs[-1] + 6) - x0
        height = min(image.height, ys[-1] + 6) - y0
        region = [
            x0 / image.width,
            y0 / image.height,
            width / image.width,
            width / height,
        ]
        table = ScanTable(cells, before, after, retries, region)
        if before and read_band and ys[0] > 80:
            panels = _panel_lines(gray, ys[0], boxes, read_band)
            if panels:
                table.before, table.recovered = panels
        return table
    return None
