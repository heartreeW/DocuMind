"""Conservative PDF layout decisions shared by inspection and conversion."""

import re
import unicodedata
from bisect import bisect_right
from collections import Counter
from dataclasses import dataclass, field
from itertools import pairwise

import pymupdf as pdf


def block_text(block):
    return "\n".join(
        "".join(span["text"] for span in line["spans"]) for line in block["lines"]
    )


def hidden_scan_layer(page, blocks):
    """Only deduplicate an invisible OCR overlay on one full-page image."""
    images = [b for b in blocks if b["type"] == 1]
    if len(images) != 1 or page.rotation:
        return ""
    rect = pdf.Rect(images[0]["bbox"])
    if (rect & page.rect).get_area() < 0.95 * page.rect.get_area():
        return ""
    text = [b for b in blocks if b["type"] == 0]
    if not text or any(
        span.get("alpha") != 0
        for b in text
        for line in b["lines"]
        for span in line["spans"]
        if span["text"].strip()
    ):
        return ""
    # Exclude transparent but normally painted text and visible overlays.
    if any(kind not in ("ignore-text", "fill-image") for kind, _ in page.get_bboxlog()):
        return ""
    return "\n\n".join(block_text(b) for b in text).strip()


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


def three_columns(blocks, width):
    """Only split a band of sustained, parallel prose with two clear gutters."""
    columns = [[], [], []]
    for block in blocks:
        for line in block["lines"]:
            x0, _, x1, _ = line["bbox"]
            col = int(x0 * 3 / width)
            if (
                not 0 <= col < 3
                or x1 > (col + 1) * width / 3
                or line.get("dir") != (1, 0)
            ):
                return None
            columns[col].append(line)
    if any(len(col) < 4 for col in columns):
        return None
    for col in columns:
        col.sort(key=lambda line: line["bbox"][1])
        starts = [line["bbox"][0] for line in col]
        if max(starts) - min(starts) > width * 0.04:
            return None
        count = 0
        for line in col:
            text = "".join(span["text"] for span in line["spans"])
            if any(unicodedata.bidirectional(c) in ("R", "AL") for c in text):
                return None
            if (
                line["bbox"][2] - line["bbox"][0] >= width * 0.16
                and sum(c.isalpha() for c in text) >= 8
            ):
                count += 1
        if count < max(3, len(col) * 0.6):
            return None
    for left, right in pairwise(columns):
        if (
            min(line["bbox"][0] for line in right)
            - max(line["bbox"][2] for line in left)
            < width * 0.025
        ):
            return None
    if (
        max(col[0]["bbox"][1] for col in columns)
        - min(col[0]["bbox"][1] for col in columns)
        > 32
    ):
        return None
    if max(col[2]["bbox"][1] for col in columns) >= min(
        col[-1]["bbox"][3] for col in columns
    ):
        return None
    # Preserve paragraphs when all their lines occupy the same column.
    result = [[], [], []]
    for block in blocks:
        groups = [[], [], []]
        for line in block["lines"]:
            groups[int(line["bbox"][0] * 3 / width)].append(line)
        for col, group in enumerate(groups):
            if group:
                box = pdf.Rect()
                for line in group:
                    box |= pdf.Rect(line["bbox"])
                result[col].append({"type": 0, "lines": group, "bbox": tuple(box)})
    return [b for col in result for b in sorted(col, key=lambda b: b["bbox"][1])]


def column_order(blocks, width):
    """Process each section independently so a full-width title stays in place."""
    if width <= 0 or any(b["type"] for b in blocks):
        return blocks, False
    start = 0
    parts = []
    changed = False
    for i in range(len(blocks) + 1):
        if i < len(blocks) and not any(
            line["bbox"][0] < width / 3 and line["bbox"][2] > width * 2 / 3
            for line in blocks[i]["lines"]
        ):
            continue
        segment = blocks[start:i]
        if segment:
            triple = three_columns(segment, width)
            if triple:
                changed = True
                parts.extend(triple)
            else:
                ordered, moved = two_columns(segment, width)
                changed |= moved
                parts.extend(ordered)
        if i < len(blocks):
            parts.append(blocks[i])
        start = i + 1
    return parts, changed


def two_columns(blocks, width):
    """Reorder two parallel columns only with a clear gutter and aligned prose."""
    mid = width / 2

    def side(b):
        x0, _, x1, _ = b["bbox"]
        return 0 if x1 < mid else 1 if x0 > mid else 2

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

    def aligned(col):
        starts = [b["bbox"][0] for b in col]
        if max(starts) - min(starts) < width * 0.07:
            return True
        # A centered table header can be indented farther than the prose.
        # Require substantial paragraphs on a common margin before allowing it.
        margin = min(starts)
        return (
            max(starts) - margin < width * 0.12
            and sum(
                b["bbox"][0] - margin < width * 0.02
                and b["bbox"][2] - b["bbox"][0] > width * 0.28
                and len(b["lines"]) >= 2
                and len(block_text(b).strip()) >= 80
                for b in col
            )
            >= 2
        )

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
            # Check the actual gutter. Short examples may extend closer to
            # the center than the opposite column without closing the gap.
            and min(b["bbox"][0] for b in right) - max(b["bbox"][2] for b in left)
            >= width * 0.017
            and abs(sides[0][0]["bbox"][1] - sides[1][0]["bbox"][1]) < 40
            and min(col[-1]["bbox"][3] for col in sides)
            > max(col[1]["bbox"][1] for col in sides)
            and all(
                sum(len(block_text(b).strip()) for b in col) >= 60
                for col in (left, right)
            )
            and all(aligned(col) for col in (left, right))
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


def numeric_row_order(band):
    """Restore left-to-right order for split rows with aligned numeric cells."""
    # The PDF extractor sorts by bottom edge. Even a font metric difference
    # of 0.2 pt can move the last value ahead of its label or year.
    rows = []
    for item in band:
        block = item[1]
        rect = pdf.Rect(block["bbox"])
        if not rows or abs(rect.y1 - rows[-1][0].y1) > 0.55 * min(
            rect.height, rows[-1][0].height
        ):
            rows.append((rect, []))
        rows[-1][1].append(item)

    candidates = []
    for _, row in rows:
        if len(row) < 2:
            continue
        ordered = sorted(row, key=lambda item: item[1]["bbox"][0])
        boxes = [pdf.Rect(b["bbox"]) for _, b in ordered]
        if any(a.x1 > b.x0 for a, b in pairwise(boxes)):
            continue
        # Exclude paragraphs, rotated writing and right-to-left text.
        if any(
            line["dir"] != (1, 0)
            or line["bbox"][3] - line["bbox"][1] < box.height * 0.75
            for (_, block), box in zip(ordered, boxes, strict=True)
            for line in block["lines"]
        ):
            continue
        cells = [block_text(b).strip() for _, b in ordered]
        if (
            not 0 < len(cells[0]) <= 48
            or any(unicodedata.bidirectional(c) in ("R", "AL") for c in cells[0])
            or not all(
                re.fullmatch(r"\(?[+−-]?\s*\d[\d ,.]*%?[*#]?\)?", cell)
                for cell in cells[1:]
            )
        ):
            continue
        candidates.append((row, ordered, boxes[-1].x1))

    # A single pair of text fragments is weak evidence. Look for another
    # row ending at the same right margin before moving a label and value.
    edges = Counter(round(edge) for _, _, edge in candidates)
    for row, ordered, edge in candidates:
        if len(row) >= 3 or sum(edges[round(edge) + dx] for dx in range(-3, 4)) >= 2:
            row[:] = ordered
    return [item for _, row in rows for item in row]


def card_text(frames, badges, blocks, tables):
    """Require a complete strip of centered labels inside separate frames."""
    strip = pdf.Rect()
    for frame in frames:
        strip |= frame
    groups = [[] for _ in frames]
    indices = []
    for i, block in enumerate(blocks):
        box = pdf.Rect(block["bbox"])
        if not strip.intersects(box):
            continue
        if block["type"] or i in tables or box not in strip:
            return None
        indices.append(i)
        # Some PDF producers emit one block per horizontal band, others
        # emit a separate block for every icon, heading and caption.
        for line in block["lines"]:
            rect = pdf.Rect(line["bbox"])
            column = next((j for j, frame in enumerate(frames) if rect in frame), None)
            if column is None or line.get("dir") != (1, 0):
                return None
            frame = frames[column]
            text = "".join(s["text"] for s in line["spans"]).strip()
            if (
                abs(rect.x0 + rect.x1 - frame.x0 - frame.x1) > frame.width * 0.14
                or not 0 < len(text) <= 60
                or any(unicodedata.bidirectional(c) in ("R", "AL") for c in text)
            ):
                return None
            groups[column].append((rect, line, text))
    if not indices or indices[-1] - indices[0] + 1 != len(indices):
        return None
    cards = []
    for frame, group in zip(frames, groups, strict=True):
        group.sort(key=lambda item: item[0].y0)
        if not 3 <= len(group) <= 6 or any(
            a[0].y1 > b[0].y0 for a, b in pairwise(group)
        ):
            return None
        icon, title, caption = group[:3]
        # A filled badge containing the first short label distinguishes
        # cards from chart bars, data cells and parallel body text.
        if (
            len(icon[2]) > 4
            or not any(
                icon[0] in badge and badge in frame and badge.y1 < title[0].y0
                for badge in badges
            )
            or not any(c.isalpha() for c in title[2])
            or not any(c.isalpha() for c in caption[2])
        ):
            return None
        bounds = pdf.Rect()
        for rect, _, _ in group:
            bounds |= rect
        cards.append(
            {
                "type": 0,
                "bbox": tuple(bounds),
                "lines": [line for _, line, _ in group],
            }
        )
    return indices, cards


def card_rows(page, drawings, blocks, tables):
    """Find rows of equal-sized filled panels with regular nonzero gaps."""
    frames, badges = [], []
    for drawing in drawings:
        if "f" not in drawing["type"]:
            continue
        rect = pdf.Rect(drawing["rect"])
        items = drawing.get("items", ())
        if len(items) == 4 and all(op[0] == "c" for op in items):
            if abs(rect.width - rect.height) <= 1:
                badges.append(rect)
        elif (
            page.rect.width * 0.09 <= rect.width <= page.rect.width * 0.34
            and 32 <= rect.height <= page.rect.height * 0.3
            and len(items) in (1, 8)
            and "".join(op[0] for op in items) in ("re", "lc" * 4, "cl" * 4)
        ):
            frames.append(rect)
    if len(frames) < 3 or len(badges) < 3:
        return
    bands = []
    for rect in sorted(frames, key=lambda r: r.y0):
        if not bands or rect.y0 - bands[-1][0].y0 > 2:
            bands.append([])
        bands[-1].append(rect)
    for band in bands:
        if not 3 <= len(band) <= 6:
            continue
        band.sort(key=lambda r: r.x0)
        first = band[0]
        gaps = [b.x0 - a.x1 for a, b in pairwise(band)]
        if (
            min(gaps) < 3
            or max(gaps) > first.width * 0.35
            or max(gaps) - min(gaps) > 3
            or band[-1].x1 - first.x0 < page.rect.width * 0.5
            or any(
                abs(r.y1 - first.y1) > 2 or abs(r.width - first.width) > 3 for r in band
            )
        ):
            continue
        group = card_text(band, badges, blocks, tables)
        if not group:
            continue
        # A connector crossing a gap could encode a different reading
        # direction. Leave flowcharts and shared grid lines in native order.
        gutters = [pdf.Rect(a.x1 + 1, a.y0, b.x0 - 1, a.y1) for a, b in pairwise(band)]
        strokes = (
            pdf.Rect(d["rect"]) + (-0.5, -0.5, 0.5, 0.5)
            for d in drawings
            if "s" in d["type"]
        )
        if not any(stroke.intersects(g) for stroke in strokes for g in gutters):
            yield group


def layout_order(page, blocks, drawings, tables):
    """Apply column ordering to independent prose bands, retaining grid indexes."""
    original = list(enumerate(blocks))
    # A dense diagram can coexist with ordinary prose. Bound the work of
    # checking drawings against blocks instead of rejecting the page outright.
    if page.rotation or len(drawings) > 1500 or len(drawings) * len(blocks) > 60000:
        return original, None
    width = page.rect.width
    obstacles, rules = [], []
    for drawing in drawings:
        rect = pdf.Rect(drawing["rect"])
        # Thin page-wide rules and central dividers do not contain text.
        if rect.height <= 1 and rect.width >= 0.65 * width:
            rules.append(rect.y0)
            continue
        if rect.height <= 1 and rect.width < width * 0.1 and drawing["type"] == "s":
            # Short inline rules (fractions, underlines) are part of the prose.
            continue
        if rect.width <= 1 and abs(rect.x0 - width / 2) < width * 0.012:
            continue
        obstacles.append(rect + (-1, -1, 1, 1))
    result, band = [], []
    anchor = None
    cards = {
        indices[0]: (indices[-1], group)
        for indices, group in card_rows(page, drawings, blocks, tables)
    }
    consumed = -1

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
            result.extend(numeric_row_order(band))
        band.clear()

    for index, block in original:
        if index <= consumed:
            continue
        if index in cards:
            flush()
            consumed, group = cards[index]
            result.extend((None, card) for card in group)
            if not anchor:
                anchor = block_text(group[0])[:80]
            continue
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


# An integer can be a monetary value even without a symbol or decimal point.
# Match codes at word edges so a product identifier isn't parsed as currency.
_UNIT = (
    r"(?<![A-Za-z])(?:USD|EUR|GBP|CNY|RMB|JPY|HKD|CAD|AUD)(?![A-Za-z])"
    r"|人民币|人民幣|[$€¥￥£%％]"
)
_SUFFIX = r"[亿億万萬千百]?元|円"
_UNIT_TOKEN = re.compile(rf"{_UNIT}|(?<=\d)\s*(?:{_SUFFIX})", re.IGNORECASE)
_AMOUNT = re.compile(
    rf"(?<!\w)\d+[.,]\d|(?:{_UNIT})\s*(?:[-−+（(]\s*)?\d"
    rf"|\d\s*(?:[)）]\s*)?(?:{_UNIT}|{_SUFFIX})",
    re.IGNORECASE,
)


def numeric_columns(row):
    columns = set()
    for i, value in enumerate(row):
        text = (value or "").strip()
        if text.startswith("(") and text.endswith(")"):
            text = text[1:-1].strip()
        # The sign can precede the unit (-$50) or the digits (USD -50).
        if text.startswith(("-", "−", "+")):
            text = text[1:].strip()
        unit = _UNIT_TOKEN.search(text)
        if unit and (unit.start() == 0 or unit.end() == len(text)):
            text = (text[: unit.start()] + text[unit.end() :]).strip()
        if any(c.isdigit() for c in text) and re.fullmatch(r"[+−-]?[\d.,/ :–-]+", text):
            columns.add(i)
    return columns


def year_labels(row):
    """Consecutive year headings can mimic the type pattern of the data."""
    years = [int(v) for v in row if re.fullmatch(r"(?:19|20)\d{2}", v)]
    return (
        len(years) >= 2
        and len(years) == len(set(years))
        and len(years) < len(row)
        and all(
            any(c.isalpha() for c in v) or re.fullmatch(r"(?:19|20)\d{2}", v)
            for v in (row if row[0] else row[1:])
        )
    )


def looks_like_amount(value):
    return bool(_AMOUNT.search(value))


def safe_label(value):
    """Limit the text duplicated across a merged header to short labels."""
    pieces = value.splitlines()
    return (
        0 < len(value) <= 160
        and len(pieces) <= 3
        and not looks_like_amount(value)
        and all(
            any(c.isalpha() for c in piece)
            or re.fullmatch(r"(19|20)\d{2}", piece.strip())
            for piece in pieces
        )
    )


def resembles_record(header, row):
    """Never drop a repeated code matching the record below."""
    for label, value in zip(header, header_key(row), strict=True):
        if (
            any(c.isdigit() for c in label)
            and any(c.isalpha() for c in label)
            and re.sub(r"\d+", "#", label) == re.sub(r"\d+", "#", value)
        ):
            return True
    return False


def consistent_units(units, *bodies):
    """Keep the explicit units seen in each column, even across blank pages."""
    for body in bodies:
        for row in body:
            for i, value in enumerate(row):
                if value and any(c.isdigit() for c in value):
                    for marker in _UNIT_TOKEN.finditer(value):
                        unit = unicodedata.normalize("NFKC", marker[0].strip()).upper()
                        if units.setdefault(i, unit) != unit:
                            return False
    return True


def compatible_records(rows):
    """Require positive column evidence despite occasionally empty amounts."""
    common = None
    types = {}
    for row in rows:
        numeric = numeric_columns(row)
        common = numeric if common is None else common & numeric
        if not common or sum(bool((v or "").strip()) for v in row) < 2:
            return False
        for i, value in enumerate(row):
            if not (value or "").strip():
                continue
            if types.setdefault(i, i in numeric) != (i in numeric):
                return False
    return True


@dataclass
class Grid:
    rows: list
    indices: list
    columns: tuple
    first: bool
    last: bool
    region: tuple
    borderless: bool = False

    @property
    def header(self):
        return header_key(self.rows[0])

    @property
    def has_header(self):
        header = self.header
        if any(looks_like_amount(header[i]) for i in numeric_columns(header)):
            return False
        return all(header) or year_labels(header)

    def render(self, *, blank_header=False):
        body = [row_md(row) for row in self.rows]
        if blank_header or not self.has_header:
            body.insert(0, row_md([""] * len(self.header)))
        body.insert(1, "|" + "---|" * len(self.header))
        return "\n".join(body)


def grouped_grid(table, blocks):
    """Recover a two-level header above a consistently ruled numeric body."""
    # A surrounding frame can make the title and notes part of the detector's
    # table. Look for a merged header followed by full-width column divisions.
    bands = table.rows
    start = next((i for i, band in enumerate(bands) if all(band.cells)), None)
    if not start:
        return None
    groups = [c for c in bands[start - 1].cells if c]
    cells = bands[start].cells
    if not 2 <= len(groups) < len(cells):
        return None
    bounds = [(c[0], c[2]) for c in cells]
    end = start
    while end < len(bands) and all(bands[end].cells):
        if [(c[0], c[2]) for c in bands[end].cells] != bounds:
            return None
        end += 1
    if any(sum(bool(c) for c in b.cells) > 1 for b in bands[end:]):
        return None
    rect = pdf.Rect(cells[0][0], groups[0][1], cells[-1][2], bands[end - 1].bbox[3])
    indices = []
    lines = []
    for i, block in enumerate(blocks):
        box = pdf.Rect(block["bbox"])
        if not rect.intersects(box):
            continue
        if block["type"] or box not in rect:
            return None
        indices.append(i)
        lines.extend(block["lines"])

    # Horizontal ruling may delimit batches of records instead of individual
    # rows. Group by vertical centers and leave unoccupied columns empty.
    lines.sort(key=lambda line: line["bbox"][1] + line["bbox"][3])
    rows = []
    edges = [c[0] for c in cells]
    center = None
    for line in lines:
        x0, y0, x1, y1 = line["bbox"]
        y = (y0 + y1) / 2
        if line["dir"] != (1, 0) or not line["spans"]:
            return None
        value = "".join(s["text"] for s in line["spans"]).strip()
        if not value:
            continue
        if center is None or y - center > (y1 - y0) * 0.35:
            # Bound expansion when a sparse drawing resembles a large grid.
            if (len(rows) + 1) * len(cells) > 100_000:
                return None
            center = y
            rows.append([""] * len(cells))
        if len(rows) == 1:
            # Only propagate a parent label within its actual merged cell.
            group = next((g for g in groups if g[0] <= x0 and x1 <= g[2]), None)
            if not group or not safe_label(value):
                return None
            columns = [
                i for i, c in enumerate(cells) if group[0] <= c[0] and c[2] <= group[2]
            ]
            if (
                len(columns) < 2
                or cells[columns[0]][0] != group[0]
                or cells[columns[-1]][2] != group[2]
            ):
                return None
        else:
            if (len(rows) == 2) != (y < cells[0][1]):
                return None
            col = bisect_right(edges, x0) - 1
            if col < 0 or x1 > cells[col][2]:
                return None
            columns = [col]
        for col in columns:
            if rows[-1][col]:
                return None
            rows[-1][col] = value

    if len(rows) < 4 or not any(rows[0]) or not all(rows[1]):
        return None
    for row in rows[2:]:
        values = row[1:]
        numeric = numeric_columns(values)
        if not row[0] or len(numeric) < 2 or len(numeric) != sum(map(bool, values)):
            return None
    header = [
        f"{parent} / {name}" if parent else name
        for parent, name in zip(rows[0], rows[1], strict=True)
    ]
    if len(set(header)) != len(header):
        return None
    return [header, *rows[2:]], indices, rect, cells


def merged_header(bands, rows):
    """Flatten nested ruled headings only when their rectangles tile each level."""
    width = len(rows[0])
    if len(rows) < 2 or sum(bool(c) for c in bands[0].cells) < 2:
        return None
    # PyMuPDF marks all but the origin of a spanning cell as None. Use
    # the physical borders, never an empty string, to infer its coverage.
    xs = sorted({x for band in bands for c in band.cells if c for x in (c[0], c[2])})
    if len(xs) != width + 1:
        return None
    edges = {x: i for i, x in enumerate(xs)}
    labels = [[] for _ in range(width)]
    bottoms = [bands[0].bbox[1]] * width
    bounds = [width] * width
    for i, band in enumerate(bands[:6]):
        top = band.bbox[1]
        divided = True
        for j, cell in enumerate(band.cells):
            if not cell:
                continue
            value = (rows[i][j] or "").strip()
            # Labels can wrap across lines. Never expand an amount into
            # multiple headings, including when it occurs in a parent.
            end = edges[cell[2]]
            if (
                cell[0] != xs[j]
                or cell[1] != top
                or not j < end <= bounds[j]
                or not safe_label(value)
            ):
                return None
            # Keep literal spaces. A line wrap between Han characters
            # should match the same heading on a wider line.
            value = "\n".join(piece.strip() for piece in value.splitlines())
            value = re.sub(r"(?<=[\u3400-\u9fff])\n(?=[\u3400-\u9fff])", "", value)
            value = value.replace("\n", " ")
            divided &= end == j + 1
            for col in range(j, end):
                if bottoms[col] != top:
                    return None
                labels[col].append(value)
                bottoms[col] = cell[3]
                bounds[col] = end
        # A complete multi-level header may be stranded at a page break.
        # write_grid keeps native text unless the next page confirms it.
        boundary = bands[i + 1].bbox[1] if i + 1 < len(bands) else band.bbox[3]
        if any(y < boundary for y in bottoms):
            return None
        if divided and all(y == boundary for y in bottoms):
            header = [" / ".join(parts) for parts in labels]
            if not i or not all(header) or len(set(header)) != width:
                return None
            cells = [(a, bands[0].bbox[1], b, boundary) for a, b in pairwise(xs)]
            return [header, *rows[i + 1 :]], cells
    return None


def page_number_in_margin(page, block, *, top):
    """Accept a labelled page counter only when its numbers match the PDF."""
    rect = pdf.Rect(block["bbox"])
    height = page.rect.height
    if block["type"] or (rect.y1 > height * 0.065 if top else rect.y0 < height * 0.935):
        return False
    text = " ".join(block_text(block).split())
    n, total = page.number + 1, page.parent.page_count
    patterns = (
        rf"(?:page|seite|pagina)\s*{n}(?:\s*(?:of|sur|von|di|/)\s*{total})?",
        rf"第\s*{n}\s*[页頁](?:\s*(?:/|共)\s*{total}\s*[页頁])?",
        rf"{n}\s*ページ",
        rf"{n}\s*/\s*{total}",
    )
    return any(re.fullmatch(pattern, text, re.IGNORECASE) for pattern in patterns)


def ruled_grids(tables, blocks):
    for table in tables:
        rows = table.extract()
        if not rows or len(rows[0]) < 2:
            continue
        bands = table.rows
        rect = pdf.Rect(table.bbox)
        title = bands[0].cells[0]
        # A single framed title belongs to the native text. Do not make
        # it a label for every metric or absorb it into a continuation.
        if (
            len(rows) >= 3
            and title
            and not any(bands[0].cells[1:])
            and title[0] == rect.x0
            and title[2] == rect.x1
            and title[3] == bands[1].bbox[1]
            and rows[0][0]
            and any(c.isalpha() for c in rows[0][0])
            and not numeric_columns(rows[1])
        ):
            rect.y0 = title[3]
            bands, rows = bands[1:], rows[1:]
        merged = None
        # A physically divided first row with an empty amount is not a
        # merged heading. Retain it as data, even if joining is disabled.
        sparse = all(bands[0].cells) and bool(numeric_columns(rows[0]))
        if not all(header_key(rows[0])) and not sparse:
            merged = merged_header(bands, rows)
            if not merged:
                recovered = grouped_grid(table, blocks)
                if recovered:
                    yield recovered
                continue
        indices = [
            i
            for i, b in enumerate(blocks)
            if b["type"] == 0 and pdf.Rect(b["bbox"]) in rect
        ]
        original = "".join(block_text(blocks[i]) for i in indices)
        # Check source cells before repeating any parent headings.
        flat = "".join(v or "" for row in rows for v in row)
        if Counter("".join(original.split())) != Counter("".join(flat.split())):
            continue
        if merged:
            rows, cells = merged
        else:
            cells = bands[0].cells
        yield rows, indices, rect, cells


def numeric_gaps(heading, body, pattern):
    """Fill only omitted numeric cells, matching every printed cell by position."""
    # Require every printed cell to identify its own heading. Check the same
    # alignment across the whole column later, including both complete rows.
    cells = [(None, None, "")] * len(heading)
    missing = set(range(len(heading)))
    last = -1
    for cell in body:
        box = cell[1]
        matches = [
            j
            for j, (_, label, _) in enumerate(heading)
            if min(
                abs(box.x0 - label.x0),
                abs(box.x1 - label.x1),
                abs(box.x0 + box.x1 - label.x0 - label.x1) / 2,
            )
            <= 3
        ]
        if len(matches) != 1 or matches[0] <= last:
            return None
        last = matches[0]
        cells[last] = cell
        missing.remove(last)
    if 0 in missing or not missing <= pattern:
        return None
    return cells, missing


def grouped_labels(upper, heading):
    """Recognize centered parent headings over identical repeated metrics."""
    # Only accept a single stub and equal groups of at least two metrics.
    # A duplicate heading or an amount alone cannot establish a parent.
    if len(upper) < 2 or (len(heading) - 1) % len(upper):
        return None
    width = (len(heading) - 1) // len(upper)
    if width < 2:
        return None
    metrics = [v for _, _, v in heading[1 : 1 + width]]
    if (
        len(set(metrics)) != width
        or heading[0][2] in metrics
        or not all(safe_label(v) for v in metrics)
    ):
        return None
    result = [heading[0][2]]
    for i, (_, box, parent) in enumerate(upper):
        left = 1 + i * width
        group = heading[left : left + width]
        if (
            not safe_label(parent)
            or not any(c.isalpha() for c in parent)
            or re.search(r"\d", re.sub(r"(?<!\d)(?:19|20)\d{2}(?!\d)", "", parent))
            or [v for _, _, v in group] != metrics
        ):
            return None
        # Each parent must fit above its own group and share its midpoint.
        first, last = group[0][1], group[-1][1]
        middle = (first.x0 + first.x1 + last.x0 + last.x1) / 4
        if (
            abs((box.x0 + box.x1) / 2 - middle) > 3
            or box.x0 < first.x0
            or box.x1 > last.x1
        ):
            return None
        result.extend(f"{parent} / {v}" for v in metrics)
    return result if len(set(result)) == len(result) else None


def borderless_grids(blocks, excluded):
    """Require a labelled header, stable numeric columns and aligned records."""
    lines = []
    counts = Counter()
    for i, block in enumerate(blocks):
        if block["type"]:
            continue
        for line in block["lines"]:
            value = "".join(s["text"] for s in line["spans"]).strip()
            if not value:
                continue
            counts[i] += 1
            if len(lines) >= 4000:
                return
            box = pdf.Rect(line["bbox"])
            if (
                line["dir"] != (1, 0)
                or len(value) > 48
                or any(unicodedata.bidirectional(c) in ("R", "AL") for c in value)
            ):
                value = ""
            lines.append(((box.y0 + box.y1) / 2, i, box, value))
    if len(lines) < 11:
        return
    bands = []
    for y, index, box, value in sorted(lines, key=lambda entry: entry[0]):
        if not bands or y - bands[-1][0] > box.height * 0.3:
            bands.append((y, []))
        bands[-1][1].append((index, box, value))
    rows = []
    for y, band in bands:
        band.sort(key=lambda cell: cell[1].x0)
        values = [cell[2] for cell in band]
        rows.append((y, band, values, numeric_columns(values)))
    for start, (y, heading, values, numbers) in enumerate(rows):
        if (
            numbers
            or not 3 <= len(values) <= 12
            or not all(any(c.isalpha() for c in v) and len(v) <= 32 for v in values)
        ):
            continue
        pitch = heading[0][1].height
        parents = []
        if len(set(values)) != len(values):
            if not start:
                continue
            above, parents, _, _ = rows[start - 1]
            if not 0.75 * pitch <= y - above <= 2 * pitch:
                continue
            values = grouped_labels(parents, heading)
            if not values:
                continue
        records = [values]
        cells = list(heading)
        pattern = None
        shared = None
        for k in range(start + 1, len(rows)):
            next_y, body, row, numeric = rows[k]
            if not numeric or next_y - y > 3 * pitch:
                break
            gaps = set()
            if len(body) < len(heading) and pattern:
                aligned = numeric_gaps(heading, body, pattern)
                if not aligned:
                    records = []
                    break
                body, gaps = aligned
                row = [cell[2] for cell in body]
                numeric = numeric_columns(row)
                # A run of incomplete records needs a numeric anchor other
                # than the stub, present in every row of the run. Alternating
                # amounts alone may instead be parts of a wrapped record.
                if (len(gaps) > 1 and not numeric - {0}) or (
                    shared is not None and not (shared & numeric)
                ):
                    records = []
                    break
                shared = numeric - {0} if shared is None else shared & numeric
                numeric |= gaps
            else:
                shared = None
            if (
                len(body) != len(heading)
                or any(not v for j, v in enumerate(row) if j not in gaps)
                or next_y - y < 0.75 * pitch
                or (pattern and numeric != pattern)
                or (parents and not all(j in numeric for j in range(1, len(heading))))
                or any(
                    v.endswith((".", "!", "?", "。", "！", "？")) or len(v.split()) > 5
                    for j, v in enumerate(row)
                    if j not in numeric
                )
            ):
                records = []
                break
            records.append(row)
            cells.extend(body)
            pattern = numeric
            y = next_y
        if len(records) < 4 or not all(records[-1]):
            continue
        # Never consume only part of a paragraph or reinterpret a rejected
        # ruled table. A clear gutter must remain between whole columns.
        used = Counter(i for i, _, _ in cells if i is not None)
        used.update(i for i, _, _ in parents)
        if any(n != counts[i] for i, n in used.items()):
            continue
        columns = []
        for j in range(len(heading)):
            col = pdf.Rect()
            anchors = []
            for _, box, _ in cells[j :: len(heading)]:
                if box is None:
                    continue
                col |= box
                anchors.append((box.x0, box.x1, (box.x0 + box.x1) / 2))
            # All entries in a column must agree on one alignment.
            if min(max(edge) - min(edge) for edge in zip(*anchors, strict=True)) > 3:
                break
            columns.append(col)
        if len(columns) != len(heading) or any(
            b.x0 - a.x1 < 0.6 * pitch for a, b in pairwise(columns)
        ):
            continue
        rect = pdf.Rect()
        for _, parent, _ in parents:
            rect |= parent
        for col in columns:
            rect |= col
        if any(rect.intersects(r) for r in excluded):
            continue
        yield records, sorted(used), rect, [box for _, box, _ in heading]


def page_grids(page, blocks, *, ruled=True):
    """Use only grids which account for complete, contiguous native blocks."""
    if page.rotation:
        return []
    result = []
    used = set()
    tables = page.find_tables().tables if ruled else []
    excluded = [pdf.Rect(t.bbox) for t in tables]
    excluded.extend(pdf.Rect(b["bbox"]) for b in blocks if b["type"])
    candidates = list(ruled_grids(tables, blocks))
    ruled_count = len(candidates)
    candidates.extend(borderless_grids(blocks, excluded))
    for i, (rows, indices, rect, cells) in enumerate(candidates):
        if not indices or used.intersection(indices):
            continue
        # Reject blocks spanning an outside paragraph or an interleaved image.
        if indices[-1] - indices[0] + 1 != len(indices):
            continue
        columns = tuple(
            round(x / page.rect.width, 4) for c in cells if c for x in (c[0], c[2])
        )
        before, after = indices[0], len(blocks) - 1 - indices[-1]
        first = rect.y0 <= page.rect.height * 0.20 and (
            before == 0
            or (before == 1 and page_number_in_margin(page, blocks[0], top=True))
        )
        last = rect.y1 >= page.rect.height * 0.80 and (
            after == 0
            or (after == 1 and page_number_in_margin(page, blocks[-1], top=False))
        )
        # Fractions of the page let the browser zoom the existing preview.
        box = (rect + (-6, -6, 6, 6)) & page.rect
        region = (
            box.x0 / page.rect.width,
            box.y0 / page.rect.height,
            box.width / page.rect.width,
            box.width / box.height,
        )
        result.append(
            Grid(rows, indices, columns, first, last, region, i >= ruled_count)
        )
        used.update(indices)
    return sorted(result, key=lambda grid: grid.indices[0])


@dataclass
class Tail:
    page: int
    index: int
    grid: Grid
    header: tuple
    start: int
    units: dict = field(default_factory=dict)

    @property
    def body(self):
        return self.grid.rows[1:] if self.grid.header == self.header else self.grid.rows

    def continuation(self, grid, page):
        """Build a new tail only if this grid continues the same table."""
        if not (self.page + 1 == page and self.grid.last and grid.first):
            return None
        if self.grid.borderless != grid.borderless:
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
        if len(set(self.header)) < 2 or not (
            all(any(c.isalpha() for c in v) for v in self.header)
            or year_labels(self.header)
        ):
            return None
        # A currency code is alphabetic, but does not make an amount
        # into a heading for a later page of otherwise similar records.
        if any(looks_like_amount(v) for v in self.header):
            return None
        previous_body = self.body
        if self.header == grid.header:
            if len(grid.rows) <= 1 or resembles_record(self.header, grid.rows[1]):
                return None
            if len(self.grid.rows) > 1:
                left, right = self.grid.rows[-1], grid.rows[1]
                prev, current = numeric_columns(left), numeric_columns(right)
                # An empty or spanned cell supplies no evidence of a type
                # change. Still require a shared numeric column when present.
                if prev != current and (
                    not prev & current
                    or any(left[i] and right[i] for i in prev ^ current)
                ):
                    return None
            body = grid.rows[1:]
        else:
            # Without repeated labels, require a consistent numeric schema.
            # A lone heading needs two corroborating records on the next page.
            if grid.borderless or year_labels(grid.header):
                return None
            body = grid.rows
            records = previous_body[-1:] + body
            if len(records) < 2 or not compatible_records(records):
                return None
        units = self.units.copy()
        if not consistent_units(units, previous_body, body):
            return None
        return Tail(page, self.index, grid, self.header, self.start, units)


def write_grid(lines, grid, page, previous, events, original, *, join):
    """Return a possible continuation anchor, or None for ordinary text."""
    continuation = previous.continuation(grid, page) if previous else None
    if continuation and not join:
        # A continuation without a repeated header has no column labels.
        # Use an empty Markdown header instead of promoting the first data row.
        if grid.header != previous.header:
            lines.append(grid.render(blank_header=True))
            body = continuation.body
            events.append(
                {
                    "page": page,
                    "kind": "pdfTable",
                    "rows": len(body),
                    "anchor": row_md(body[0]),
                    "region": grid.region,
                    "block": len(lines) - 1,
                    "offset": 2,
                }
            )
            continuation.index = len(lines) - 1
            return continuation
        continuation = None
    if continuation:
        rows = [row_md(r) for r in continuation.body]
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
        return continuation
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
            "rows": len(grid.rows) - int(grid.has_header),
            "offset": 0 if grid.has_header else 2,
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
