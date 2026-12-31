"""Conservative projection of merged Office cells onto rectangular Markdown tables."""

import re

_CURRENCY = r"(?:USD|EUR|GBP|CNY|RMB|JPY|HKD|CAD|AUD|人民币|人民幣|[$¥￥€£])"
_AMOUNT = re.compile(
    rf"(?<![a-z\d])\d+[.,]\d|{_CURRENCY}\s*[-−+(（]?\s*\d"
    rf"|\d\s*(?:[%％]|[亿億万萬千百]?元|{_CURRENCY})",
    re.IGNORECASE,
)


def heading_label(value):
    # Emphasis can surround a year in Word. An amount with alphabetic units
    # is still data: never duplicate it across a merged group's children.
    value = value.strip().strip("*").strip()
    return (
        len(value) <= 160
        and not value.startswith("=")
        and "![" not in value
        and not _AMOUNT.search(value)
        and (
            any(c.isalpha() for c in value)
            or bool(re.fullmatch(r"(?:19|20)\d\d", value))
        )
    )


def nested_header(rows, spans, start):
    """Follow explicit merge rectangles. A real blank is never a parent label."""
    width = len(rows[start])
    tops = [start] * width
    parents = [(0, width)] * width
    names = [[] for _ in range(width)]
    for y in range(start, min(start + 6, len(rows) - 1)):
        split = False
        for x, value in enumerate(rows[y]):
            if tops[x] > y:
                if value:
                    return None
                continue
            height, length = spans.get((y, x), (1, 1))
            end = x + length
            left, right = parents[x]
            if (
                not heading_label(value)
                or not left <= x < end <= right
                or y + height >= len(rows)
                or (y == start and height == length == 1)
                or any(tops[j] > y for j in range(x, end))
            ):
                return None
            for j in range(x, end):
                tops[j] = y + height
                parents[j] = (x, end)
                names[j].append(value)
            split |= length > 1
        if y == start and not split:
            return None
        if not split and max(tops) == y + 1:
            header = [" / ".join(parts) for parts in names]
            if len(set(header)) == width:
                return header, y + 1
            return None
    return None


def markdown_rows(rows, spans, *, blank_header=False):
    """Values must already be escaped. Preserve horizontal and vertical holes."""
    width = len(rows[0])
    start = 0
    if (
        spans.get((0, 0)) == (1, width)
        and width > 1
        and len(rows) >= 3
        and rows[0][0].strip()
        and not any(rows[0][1:])
    ):
        yield "### " + rows[0][0]
        yield ""
        start = 1
    nested = nested_header(rows, spans, start) if spans else None
    if nested:
        header, start = nested
    elif blank_header and not all(heading_label(value) for value in rows[start]):
        header = [""] * width
    else:
        header = rows[start]
        start += 1
    yield "| " + " | ".join(header) + " |"
    yield "|" + "---|" * width
    for row in rows[start:]:
        yield "| " + " | ".join(row) + " |"


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
TABLE = re.compile(r"(?m)^(?:\|[^\n]*\|[ \t]*(?:\n|$)){2,}")
_SEPARATORS = {W + tag for tag in ("p", "br", "cr", "tab")}


def _word_rows(table, markdown):
    """Recover omitted Word vertical spans only after matching each source row."""
    lines = markdown.splitlines()
    if len(lines) < 3 or not re.fullmatch(r"\|(?: *:?-+:? *\|)+", lines[1]):
        return None
    blank = not lines[0].replace("|", "").strip()
    rendered = lines[2:] if blank else [lines[0], *lines[2:]]
    trs = table.findall(W + "tr")
    if len(trs) != len(rendered) or not trs:
        return None
    rows, spans, active = [], {}, {}
    changed = False
    count = 0
    for y, (tr, line) in enumerate(zip(trs, rendered, strict=True)):
        row, visible, ongoing = [], [], {}
        if tr.find(f"{W}trPr/{W}gridBefore") is not None:
            return None
        for tc in tr.findall(W + "tc"):
            x = len(row)
            span = tc.find(f"{W}tcPr/{W}gridSpan")
            size = span.get(W + "val", "1") if span is not None else "1"
            if not re.fullmatch(r"[1-9][0-9]{0,2}", size):
                return None
            width = int(size)
            count += width
            if count > 300000:
                return None
            merge = tc.find(f"{W}tcPr/{W}vMerge")
            if not tc.findall(W + "p") or any(
                node.tag in {W + "tbl", W + "drawing", W + "hyperlink"}
                for node in tc.iter()
            ):
                return None
            # Match the converter's single-line table cells while keeping
            # digits on either side of explicit Word breaks separate.
            value = "".join(
                " " if node.tag in _SEPARATORS else node.text or ""
                for node in tc.iter()
                if node.tag == W + "t" or node.tag in _SEPARATORS
            ).strip()
            if "\n" in value or "\r" in value:
                return None
            # MarkItDown escapes literal emphasis characters but leaves
            # pipes unescaped. Match its text before adding GFM escapes.
            output = re.sub(r"([\\|*_])", r"\\\1", value)
            value = re.sub(r"([*_])", r"\\\1", value)
            for tag, marker in (("b", "**"), ("i", "*")):
                flag = tc.find(f".//{W}{tag}")
                if (
                    value
                    and flag is not None
                    and flag.get(W + "val", "1") not in ("0", "false")
                ):
                    value = marker + value + marker
                    output = marker + output + marker
            changed |= width > 1 or merge is not None or "|" in value
            if merge is not None and merge.get(W + "val", "continue") == "continue":
                if value or x not in active or spans[active[x]][1] != width:
                    return None
                origin = ongoing[x] = active[x]
                spans[origin] = (y - origin[0] + 1, width)
            else:
                if merge is not None:
                    if merge.get(W + "val") != "restart":
                        return None
                    ongoing[x] = (y, x)
                if merge is not None or width > 1:
                    spans[(y, x)] = (1, width)
                visible.extend([value, *([""] * (width - 1))])
            row.extend([output, *([""] * (width - 1))])
        # Rich content, formulas, images and links stay in the original
        # converter output if we cannot account for every character.
        expected = "|" + "|".join(visible) + "|"
        if (
            not row
            or (rows and len(row) != len(rows[0]))
            or "".join(expected.split()) != "".join(line.split())
        ):
            return None
        rows.append(row)
        active = ongoing
    return list(markdown_rows(rows, spans, blank_header=blank)) if changed else None


def restore_word_tables(document, markdown):
    """Leave ordinary tables and surrounding document formatting untouched."""
    tables = list(document.iter(W + "tbl"))
    matches = list(TABLE.finditer(markdown))
    if not tables or len(tables) != len(matches):
        return markdown
    cursor, output = 0, []
    for table, match in zip(tables, matches, strict=True):
        replacement = _word_rows(table, match[0])
        if replacement:
            output.append(markdown[cursor : match.start()])
            output.append("\n".join(replacement))
            if match[0].endswith("\n"):
                output.append("\n")
            cursor = match.end()
    return "".join(output) + markdown[cursor:]
