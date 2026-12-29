"""Conservative PDF layout decisions shared by inspection and conversion."""

import re
from collections import Counter
from dataclasses import dataclass
from itertools import pairwise

import pymupdf as pdf


def block_text(block):
    return "\n".join(
        "".join(span["text"] for span in line["spans"]) for line in block["lines"]
    )


@dataclass
class ScanBody:
    rect: pdf.Rect
    parts: tuple

    def render(self, page):
        # Render the page crop once so words cut by a strip seam stay together.
        clip = self.rect * page.rotation_matrix
        scale = min(3, 3000 / max(clip.width, clip.height))
        return page.get_pixmap(
            matrix=pdf.Matrix(scale, scale), clip=clip, annots=False
        ).tobytes("png")


def scan_body(page, images):
    """Find large images or a contiguous stack of wide scan strips under a header."""
    bounds = page.rect * page.derotation_matrix
    if not images or not bounds.get_area():
        return None
    rects = [pdf.Rect(im["bbox"]) & bounds for im in images]
    largest = max(range(len(rects)), key=lambda k: rects[k].get_area())
    threshold = 0.55 * bounds.get_area()
    words = page.get_text("words")
    if any(
        0.13 < ((word[1] + word[3]) / 2 - bounds.y0) / bounds.height < 0.87
        for word in words
    ):
        return None

    # Require matching edges, contiguous seams and a clean crop. Independent
    # illustrations, overlaid text and overlapping backgrounds stay separate.
    wide = sorted(
        (
            k
            for k, r in enumerate(rects)
            if r.width >= bounds.width * 0.7 and r.height > 0
        ),
        key=lambda k: rects[k].y0,
    )
    if len(wide) >= 2:
        top = rects[wide[0]]
        bottom = rects[wide[-1]]
        area = top | bottom
        if (
            area.get_area() >= threshold
            and all(
                abs(rects[k].x0 - top.x0) <= 1 and abs(rects[k].x1 - top.x1) <= 1
                for k in wide
            )
            and all(abs(rects[a].y1 - rects[b].y0) <= 0.75 for a, b in pairwise(wide))
            and not any(area.intersects(pdf.Rect(w[:4])) for w in words)
            and not any(
                area.intersects(r) for r in rects if r.width < bounds.width * 0.7
            )
        ):
            return ScanBody(area, tuple(wide))
    if rects[largest].get_area() >= threshold:
        return ScanBody(rects[largest], (largest,))
    return None


def column_order(blocks, width):
    """Reorder two parallel columns only with a clear gutter and aligned prose."""
    if any(b["type"] for b in blocks):
        return blocks, False
    mid = width / 2

    def side(b):
        x0, _, x1, _ = b["bbox"]
        return 0 if x1 < mid - width * 0.012 else 1 if x0 > mid + width * 0.012 else 2

    # PDF producers can combine lines from both columns into one block.
    # Only split candidates with a clear central gap. Keep the originals if
    # the surrounding band fails the prose and alignment checks below.
    candidates = []
    for block in blocks:
        sides = {side(line) for line in block["lines"]}
        if sides == {0, 1}:
            for line in block["lines"]:
                candidates.append(
                    ({"type": 0, "bbox": line["bbox"], "lines": [line]}, block)
                )
        else:
            candidates.append((block, block))
    ordered, band, originals = [], [], []
    changed = False

    def flush():
        nonlocal changed
        left, right = ([b for b in band if side(b) == s] for s in (0, 1))
        # Count actual lines as some producers write one multi-line block
        # per column. Use geometric extents independently of producer order.
        sides = [[line for b in col for line in b["lines"]] for col in (left, right)]
        for col in sides:
            col.sort(key=lambda line: line["bbox"][1])
        if (
            min(map(len, sides)) >= 3
            and abs(sides[0][0]["bbox"][1] - sides[1][0]["bbox"][1]) < 40
            and min(col[-1]["bbox"][3] for col in sides)
            > max(col[1]["bbox"][1] for col in sides)
            and all(
                sum(len(block_text(b).strip()) for b in col) >= 60
                for col in (left, right)
            )
            and all(
                max(b["bbox"][0] for b in col) - min(b["bbox"][0] for b in col)
                < width * 0.07
                for col in (left, right)
            )
        ):
            merged = sorted(left, key=lambda b: b["bbox"][1]) + sorted(
                right, key=lambda b: b["bbox"][1]
            )
            ordered.extend(merged)
            changed |= originals != merged
        else:
            ordered.extend(originals)
        band.clear()
        originals.clear()

    for block, original in candidates:
        if side(block) == 2:
            flush()
            ordered.append(block)
        else:
            band.append(block)
            if not originals or originals[-1] is not original:
                originals.append(original)
    flush()
    return ordered, changed


def layout_order(page, blocks, drawings, tables):
    """Apply column ordering to independent prose bands, retaining grid indexes."""
    original = list(enumerate(blocks))
    if page.rotation or len(drawings) > 200:
        return original, None
    width = page.rect.width
    obstacles, rules = [], []
    for drawing in drawings:
        rect = pdf.Rect(drawing["rect"])
        # Thin page-wide rules and central dividers do not contain text.
        if rect.height <= 1 and rect.width >= 0.65 * width:
            rules.append(rect.y0)
            continue
        if rect.width <= 1 and abs(rect.x0 - width / 2) < width * 0.012:
            continue
        obstacles.append(rect + (-1, -1, 1, 1))
    result, band = [], []
    anchor = None

    def flush():
        nonlocal anchor
        if not band:
            return
        ordered, changed = column_order([b for _, b in band], width)
        if changed:
            # A split prose block no longer has a one-to-one index. Only
            # original table/image indexes are needed by the caller.
            result.extend((None, b) for b in ordered)
            if not anchor:
                anchor = block_text(ordered[0])[:80]
        else:
            result.extend(band)
        band.clear()

    for index, block in original:
        if band and any(band[-1][1]["bbox"][3] <= y <= block["bbox"][1] for y in rules):
            flush()
        if (
            index in tables
            or block["type"]
            or any(pdf.Rect(block["bbox"]).intersects(r) for r in obstacles)
        ):
            flush()
            result.append((index, block))
        else:
            band.append((index, block))
    flush()
    return result, anchor


def row_md(row):
    return (
        "| "
        + " | ".join(
            (v or "").replace("\\", r"\\").replace("|", r"\|").replace("\n", " ")
            for v in row
        )
        + " |"
    )


def header_key(row):
    return tuple(" ".join((v or "").split()) for v in row)


def numeric_columns(row):
    return {
        i
        for i, value in enumerate(row)
        if any(c.isdigit() for c in (value or ""))
        and re.fullmatch(r"[+−$€¥£%-]?[\d.,/ :–-]+%?", (value or "").strip())
    }


@dataclass
class Grid:
    rows: list
    indices: list
    columns: tuple
    first: bool
    last: bool
    region: tuple

    @property
    def header(self):
        return header_key(self.rows[0])

    def render(self):
        body = [row_md(row) for row in self.rows]
        body.insert(1, "|" + "---|" * len(self.header))
        return "\n".join(body)


def page_grids(page, blocks):
    """Use ruled grids only when the cell text accounts for the native blocks."""
    if page.rotation:
        return []
    result = []
    used = set()
    for table in page.find_tables().tables:
        rows = table.extract()
        if not rows or len(rows[0]) < 2 or not all(header_key(rows[0])):
            continue
        rect = pdf.Rect(table.bbox)
        indices = [
            i
            for i, b in enumerate(blocks)
            if b["type"] == 0 and pdf.Rect(b["bbox"]) in rect
        ]
        if not indices or used.intersection(indices):
            continue
        # Reject blocks spanning an outside paragraph or an interleaved image.
        if indices[-1] - indices[0] + 1 != len(indices):
            continue
        original = "".join(block_text(blocks[i]) for i in indices)
        flat = "".join(v or "" for row in rows for v in row)
        if Counter("".join(original.split())) != Counter("".join(flat.split())):
            continue
        cells = table.rows[0].cells
        columns = tuple(
            round(x / page.rect.width, 4) for c in cells if c for x in (c[0], c[2])
        )
        first = rect.y0 <= page.rect.height * 0.20 and indices[0] == 0
        last = rect.y1 >= page.rect.height * 0.80 and indices[-1] == len(blocks) - 1
        # Fractions of the page let the browser zoom the existing preview.
        box = (rect + (-6, -6, 6, 6)) & page.rect
        region = (
            box.x0 / page.rect.width,
            box.y0 / page.rect.height,
            box.width / page.rect.width,
            box.width / box.height,
        )
        result.append(Grid(rows, indices, columns, first, last, region))
        used.update(indices)
    return result


@dataclass
class Tail:
    page: int
    index: int
    grid: Grid
    header: tuple
    start: int

    def continuation(self, grid, page):
        if not (self.page + 1 == page and self.grid.last and grid.first):
            return None
        if len(self.header) != len(grid.header) or len(self.grid.columns) != len(
            grid.columns
        ):
            return None
        if any(
            abs(a - b) > 0.006
            for a, b in zip(self.grid.columns, grid.columns, strict=True)
        ):
            return None
        if len(set(self.header)) < 2 or not all(
            any(c.isalpha() for c in v) for v in self.header
        ):
            return None
        if self.header == grid.header:
            if len(grid.rows) <= 1:
                return None
            if len(self.grid.rows) > 1:
                prev = numeric_columns(self.grid.rows[-1])
                current = numeric_columns(grid.rows[1])
                if prev and current and prev != current:
                    return None
            return grid.rows[1:]
        # No repeated header. Require a consistent numeric data schema. A lone
        # header at a page break needs two corroborating data rows on the next page.
        pattern = numeric_columns(grid.rows[0])
        if not pattern or any(numeric_columns(row) != pattern for row in grid.rows):
            return None
        if len(self.grid.rows) == 1 and self.grid.header == self.header:
            return grid.rows if len(grid.rows) > 1 else None
        if numeric_columns(self.grid.rows[-1]) == pattern:
            return grid.rows
        return None


def write_grid(lines, grid, page, previous, events, original, *, join):
    """Return a possible continuation anchor, or None for ordinary text."""
    continuation = previous.continuation(grid, page) if previous else None
    if continuation and not join:
        # A continuation without a repeated header has no column labels.
        # Use an empty Markdown header instead of promoting the first data row.
        if grid.header != previous.header:
            blank = "| " + " | ".join("" for _ in grid.header) + " |"
            rows = [row_md(r) for r in continuation]
            lines.append("\n".join([blank, "|" + "---|" * len(grid.header), *rows]))
            events.append(
                {
                    "page": page,
                    "kind": "pdfTable",
                    "rows": len(rows),
                    "anchor": rows[0],
                    "region": grid.region,
                    "block": len(lines) - 1,
                    "offset": 2,
                }
            )
            return Tail(page, len(lines) - 1, grid, previous.header, previous.start)
        continuation = None
    if continuation:
        rows = [row_md(r) for r in continuation]
        if previous.start == previous.page and len(previous.grid.rows) == 1:
            lines[previous.index] = previous.grid.render()
            events.append(
                {
                    "page": previous.page,
                    "kind": "pdfTable",
                    "rows": 0,
                    "anchor": row_md(previous.grid.rows[0]),
                    "region": previous.grid.region,
                    "block": previous.index,
                }
            )
        row_offset = lines[previous.index].count("\n") + 1
        lines[previous.index] += "\n" + "\n".join(rows)
        events.append(
            {
                "page": page,
                "kind": "pdfJoined",
                "start": previous.start,
                "rows": len(rows),
                "anchor": rows[0],
                "region": grid.region,
                "block": previous.index,
                "offset": row_offset,
            }
        )
        return Tail(page, previous.index, grid, previous.header, previous.start)
    if len(grid.rows) == 1:
        # Keep the native text unless the following page confirms a split header.
        lines.append(original)
        return (
            Tail(page, len(lines) - 1, grid, grid.header, page) if grid.last else None
        )
    events.append(
        {
            "page": page,
            "kind": "pdfTable",
            "rows": len(grid.rows) - 1,
            "anchor": row_md(grid.rows[0]),
            "region": grid.region,
            "block": len(lines),
        }
    )
    lines.append(grid.render())
    return Tail(page, len(lines) - 1, grid, grid.header, page)


def index_table_rows(lines, events):
    """Store line numbers so repeated headers/values jump to the right table."""
    indexes = {}
    number = 1
    for i, line in enumerate(lines):
        if line:
            indexes[i] = number
            number += line.count("\n") + 2
    for event in events:
        if "block" in event:
            event["line"] = indexes[event.pop("block")] + event.pop("offset", 0)
