"""Keep OCR repairs and review highlights tied to the corresponding printed line."""

import math
import re
from collections import Counter
from statistics import median

from fidelity import _ISOLATED, _MISSING, _SUSPECT, _TERM, code_alternative

_SIGNED = re.compile(r"[+−-] [0-9]{1,9}[.,][0-9]{1,6}%?")


def _pixels(row, size):
    bounds = row.get("bounds")
    if (
        not isinstance(bounds, (list, tuple))
        or len(bounds) != 4
        or not all(type(v) in (int, float) and 0 <= v <= 1 for v in bounds)
    ):
        return None
    x, y, right, bottom = bounds
    width, height = size
    if (right - x) * width < 4 or (bottom - y) * height < 4:
        return None
    return (
        math.floor(x * width),
        math.floor(y * height),
        math.ceil(right * width),
        math.ceil(bottom * height),
    )


def _tight_sign(frame, printed):
    """Two independent ink thresholds must show a tight gap after a real sign."""
    gray = frame.convert("L")
    for threshold in (105, 165):
        ink = gray.point([255] * threshold + [0] * (256 - threshold))
        bounds = ink.getbbox()
        if not bounds:
            return False
        height = bounds[3] - bounds[1]
        if height < 18:
            return False
        columns, _ = ink.getprojection()
        runs = list(re.finditer(b"\x01+", bytes(columns)))
        if len(runs) != len(printed):
            return False
        sign = ink.crop((runs[0].start(), 0, runs[0].end(), frame.height))
        left, top, right, bottom = sign.getbbox()
        if not (
            0.2 * height <= right - left <= height
            and bounds[1] + height * 0.2
            < (top + bottom) / 2
            < bounds[1] + height * 0.82
        ):
            return False
        thickness = (bottom - top) / (right - left)
        if not (0.72 <= thickness <= 1.36 if printed[0] == "+" else thickness <= 0.45):
            return False
        # Require comparable pitch to the other digits. A real blank before
        # the first digit must survive even if the rest of the line is narrow.
        digits = [i for i, ch in enumerate(printed) if ch.isdigit()]
        if any(runs[i].end() - runs[i].start() < height * 0.16 for i in digits):
            return False
        centers = [(m.end() + m.start()) / 2 for m in runs]
        pitches = [
            centers[i] - centers[i - 1] for i in digits if printed[i - 1].isdigit()
        ]
        if (
            not pitches
            or runs[1].start() - runs[0].end() > height * 0.31
            or centers[1] - centers[0] > 1.24 * median(pitches)
        ):
            return False
    return True


def join_signs(image, layout, text):
    """Remove only an OCR-invented space in a standalone signed decimal.

    Work on copies: original recognition is retained in the report and cache.
    Never join separated observations, prose, ranges, equations or two cells.
    """
    candidates = [
        (i, b["text"]) for i, b in enumerate(layout) if _SIGNED.fullmatch(b["text"])
    ]
    if not candidates:
        return layout, text, 0
    counts = Counter(text.splitlines())
    seen = Counter(v for _, v in candidates)
    output = list(layout)
    replacements = {}
    for i, value in candidates[:128]:
        if counts[value] != 1 or seen[value] != 1:
            continue
        rect = _pixels(layout[i], image.size)
        if not rect:
            continue
        l, t, r, b = rect
        if not 18 <= b - t <= 256 or not b - t < r - l <= 2048:
            continue
        joined = value.replace(" ", "")
        if _tight_sign(image.crop(rect), joined):
            output[i] = {**layout[i], "text": joined}
            replacements[value] = joined
    if not replacements:
        return layout, text, 0
    body = "\n".join(replacements.get(line, line) for line in text.split("\n"))
    return output, body, len(replacements)


def focus_checks(checks, layout, size):
    """Attach the padded source row only for unambiguous, positionable findings."""
    if not checks or not layout:
        return
    targets = {c["text"]: c for c in checks if c["reason"] != "duplicateLine"}
    hits = {}
    for row in layout:
        line = row["text"]
        # Count even rows missing geometry, e.g. from an old checkpoint.
        for pattern in (_SUSPECT, _MISSING, _TERM, _ISOLATED):
            for match in pattern.finditer(line):
                key = match[1] if pattern is _ISOLATED else match[0]
                if key in targets:
                    hits[key] = row if key not in hits else None
    for key, row in hits.items():
        if not row:
            continue
        bounds = _pixels(row, size)
        if not bounds:
            continue
        source_region(targets[key], bounds, size)


def source_region(target, bounds, size):
    """Keep the region displayed for review aligned with its local OCR crop."""
    width, height = size
    l, t, r, b = bounds
    pad = max(3, round((b - t) * 0.34))
    y = max(0, t - pad)
    h = min(height, b + pad) - y
    side = max(pad, (3 * h - (r - l)) // 2)
    x = max(0, l - side)
    w = min(width, r + side) - x
    if w / h < 1.1 or w / h > 60:
        return
    # Keep a smaller read rectangle than the preview, so surrounding
    # text and table rules stay out of a second recognition pass.
    target["rect"] = [l / width, t / height, r / width, b / height]
    target["region"] = [x / width, y / height, w / width, w / h]


def aligned_glyph(first, other):
    """Compare two masks on the same baseline, tolerating one edge pixel."""
    if (
        first.height != other.height
        or min(first.width, other.width) < 5
        or abs(first.width - other.width) > 1
    ):
        return False
    return _glyphs_close(first, other, 0.06)


def _glyphs_close(first, other, tolerance):
    from PIL import Image, ImageChops

    size = (max(first.width, other.width) + 2, first.height)
    sample = Image.new("L", size)
    sample.paste(first, (1, 0))
    # A one-pixel edge caused by antialiasing can stretch the entire shape
    # under nearest-neighbour resizing. Compare at native resolution as well.
    limit = tolerance * first.histogram()[255]
    for shift in (1, 0, 2):
        candidate = Image.new("L", size)
        candidate.paste(other, (shift, 0))
        if ImageChops.difference(sample, candidate).histogram()[255] <= limit:
            return True
    return False


def _same_zero(first, other):
    """Allow a thin antialiased outline to move by one pixel, never rescale it."""
    from PIL import Image, ImageChops, ImageFilter

    if aligned_glyph(first, other):
        return True
    if abs(first.width - other.width) > 1:
        return False
    size = (max(first.width, other.width), first.height)
    for a, b in ((first, other), (other, first)):
        _, top, _, end = a.getbbox()
        _, y, _, bottom = b.getbbox()
        height = end - top
        mass = a.histogram()[255]
        if (
            abs(top - y) > 1
            or abs(end - bottom) > 1
            or not 0.5 * height <= a.width <= height
            or not 0.2 <= mass / (a.width * height) <= 0.55
            or abs(mass - b.histogram()[255]) > 0.09 * mass
        ):
            return False
        src, ref = Image.new("L", size), Image.new("L", size)
        src.paste(a)
        ref.paste(b)
        if ImageChops.subtract(src, ref.filter(ImageFilter.MaxFilter(3))).getbbox():
            return False
    return True


def _distinct_lower_l(letter, one):
    """A serif l needs a left shoulder, wide foot and a visibly different 1."""
    _, top, w, end = letter.getbbox()
    _, y, _, bottom = one.getbbox()
    height = end - top
    if (
        height < 20
        or abs(y - top) > 2
        or abs(bottom - end) > 2
        or abs(one.width - w) > 0.3 * w
    ):
        return False
    shoulder = letter.crop((0, top, w, top + height // 4)).getbbox()
    left, _, right, _ = letter.crop((0, end - height // 4, w, end)).getbbox()
    # A capital I in the putative numeric suffix is not a reference 1.
    # Require a diagonal flag descending to the left from the stem.
    flag = one.crop((0, y, one.width, y + height // 4))
    tip = flag.crop((0, 0, flag.width, 1)).getbbox()[0]
    return (
        shoulder[2] <= 0.8 * w
        and right - left >= 0.8 * w
        and tip - flag.getbbox()[0] >= 0.22 * one.width
        and flag.getbbox()[2] <= 0.8 * one.width
        and not _glyphs_close(one, letter, 0.14)
    )


def _round_o(control):
    """An a may enclose a hole but lacks the half-turn symmetry of an italic o."""
    from PIL import Image, ImageChops

    loop = control.crop(control.getbbox())
    flipped = loop.transpose(Image.Transpose.ROTATE_180)
    delta = ImageChops.difference(loop, flipped).histogram()[255]
    return delta <= 0.4 * loop.histogram()[255]


def _confirmed_mask(gray, letters, index, donor, controls, threshold):
    ink = gray.point([255] * threshold + [0] * (256 - threshold))
    runs = list(re.finditer(b"\x01+", bytes(ink.getprojection()[0])))
    if len(runs) != len(letters):
        return False

    def glyph(j):
        return ink.crop((runs[j].start(), 0, runs[j].end(), ink.height))

    target = glyph(index)
    if letters[index] == "l":
        return aligned_glyph(target, glyph(donor)) and all(
            _distinct_lower_l(target, glyph(j)) for j in controls
        )
    _, top, _, bottom = target.getbbox()
    height = bottom - top
    if height < 22 or not _same_zero(target, glyph(donor)):
        return False
    for j in controls:
        oval = _oval_extent(ink, runs[j])
        if not oval:
            return False
        y, end = oval
        if not (0.55 * height <= end - y <= 0.82 * height and abs(end - bottom) <= 2):
            return False
        if threshold == 165 and not _round_o(glyph(j)):
            return False
    return True


def _printed_code(frame, line, index):
    """Require a matching glyph and a contrasting one from this printed line."""
    letters = line.replace(" ", "")
    index -= line[:index].count(" ")
    suffix = re.search(r"[0-9]{2,12}$", letters)
    if not suffix or not 0 < index < suffix.start():
        return False
    if letters[index] == "0" and "0" in suffix[0]:
        donor = letters.index("0", suffix.start())
        controls = [j for j in (index - 1, index + 1) if letters[j] == "o"]
    elif (
        letters[index] == "l" and index + 1 == suffix.start() and "l" in letters[:index]
    ):
        donor = letters.index("l")
        controls = [j for j in range(suffix.start(), len(letters)) if letters[j] == "1"]
    else:
        return False
    if not controls:
        return False

    def confirmed(gray):
        def matches(threshold):
            return _confirmed_mask(gray, letters, index, donor, controls, threshold)

        # A blurred thin stroke can disappear in the darkest mask.
        return matches(165) and (matches(105) or matches(130))

    gray = frame.convert("L")
    return confirmed(gray) or confirmed(_upright(gray))


def _keep_confirmed_codes(image, layout, text, counts, checks):
    pending = {
        c["text"]
        for c in checks
        if c["reason"] == "ambiguousCode"
        and not c.get("suggestion")
        and not c.get("evidence")
        and counts[c["text"]] == 1
        and "0" in c["text"]
    }
    if not pending:
        return
    lines = set(text.splitlines())
    seen = Counter(token for row in layout for token in _TERM.findall(row["text"]))
    verified = set()
    budget = 16
    for row in layout:
        line = row["text"]
        if line not in lines or not re.fullmatch(r"[A-Za-z0-9 ]{5,100}", line):
            continue
        alternate = code_alternative(line)
        if not alternate:
            continue
        match, index, _ = alternate
        token = match[0]
        if (
            token not in pending
            or seen[token] != 1
            or line[index] not in "0l"
            or (line[index] == "l" and line != token)
            or not re.fullmatch(r"(?: [0-9]{2,12})?", line[match.end() :])
        ):
            continue
        rect = _pixels(row, image.size)
        if not rect:
            continue
        l, t, r, b = rect
        if not 22 <= b - t <= 256 or not b - t < r - l <= 2048:
            continue
        if _printed_code(image.crop(rect), line, index):
            verified.add(token)
        budget -= 1
        if not budget:
            break
    if verified:
        checks[:] = [
            c
            for c in checks
            if c["text"] not in verified
            or c["reason"] != "ambiguousCode"
            or c.get("suggestion")
            or c.get("evidence")
        ]


def _different_shapes(frame, word, pairs):
    """A warning only: repeated digits look different within the same identifier."""
    from PIL import Image, ImageChops

    gray = frame.convert("L")
    for threshold in (105, 165):
        ink = gray.point([255] * threshold + [0] * (256 - threshold))
        columns, _ = ink.getprojection()
        runs = list(re.finditer(b"\x01+", bytes(columns)))
        if len(runs) != len(word):
            return False

        def glyph(i, runs=runs, ink=ink):
            run = runs[i]
            piece = ink.crop((run.start(), 0, run.end(), ink.height))
            return piece.crop(piece.getbbox())

        def distinct(i, j, glyph=glyph):
            first, other = glyph(i), glyph(j)
            if (
                min(first.height, other.height) < 20
                or min(first.width, other.width) < 4
            ):
                return False
            if first.height / other.height < 0.8 or first.height / other.height > 1.25:
                return False
            other = other.resize(first.size, Image.Resampling.NEAREST)
            delta = ImageChops.difference(first, other).histogram()[255]
            return delta > 0.19 * max(first.histogram()[255], other.histogram()[255])

        pairs = [(i, j) for i, j in pairs if distinct(i, j)]
        if not pairs:
            return False
    return True


def _oval_extent(ink, run, *, check_caps=True):
    """An isolated loop needs ink on both sides of its centre."""
    part = ink.crop((run.start(), 0, run.end(), ink.height))
    _, top, w, end = part.getbbox()
    height = end - top
    if height < 14 or not 0.4 * height <= w <= 1.25 * height:
        return None
    mid_x, mid_y = w // 2, (top + end) // 2
    sections = [part.crop((0, mid_y, w, mid_y + 1))]
    if check_caps:
        sections.append(part.crop((mid_x, top, mid_x + 1, end)))
    for section in sections:
        line = section.tobytes()
        sides = list(re.finditer(b"\xff+", line))
        if len(sides) != 2 or not sides[0].end() <= len(line) // 2 < sides[1].start():
            return None
    return top, end


def _mismatched_ovals(gray, token, double):
    """Compare internal 00 with a final zero, or a supposed o with the final 1."""
    previous = None
    for threshold in (140, 165):
        ink = gray.point([255] * threshold + [0] * (256 - threshold))
        runs = list(re.finditer(b"\x01+", bytes(ink.getprojection()[0])))

        def extent(run, ink=ink):
            return ink.crop((run.start(), 0, run.end(), ink.height)).getbbox()[1::2]

        if double:
            # Both internal zeroes should agree with a known numerical zero.
            if len(runs) != len(token):
                return False
            index = token.index("00")
            reference = _oval_extent(ink, runs[token.rindex("0")])
            targets = runs[index : index + 2]
        else:
            # Locate from the right. Italic ascenders in the prefix may touch.
            if not 5 <= len(runs) <= len(token) + 1:
                return False
            reference = extent(runs[-1])
            targets = [runs[-2]]
        if not reference or reference[1] - reference[0] < 20:
            return False
        top, bottom = reference
        height = bottom - top
        centres = [(m.start() + m.end()) / 2 for m in targets]
        if previous and any(abs(a - b) > 2 for a, b in zip(previous, centres)):
            return False
        previous = centres
        if not double and not any(
            0.55 * height <= b - t <= 0.82 * height and abs(b - bottom) <= 2
            for t, b in map(extent, runs[:-3])
        ):
            return False
        for target in targets:
            # The thin caps of a blurred oval may disappear at lower contrast.
            # Its side strokes must still frame the centre in both masks.
            oval = _oval_extent(ink, target, check_caps=threshold == 165)
            if not oval or abs(oval[1] - bottom) > 2:
                return False
            if double:
                if not 0.55 * height <= oval[1] - oval[0] <= 0.82 * height:
                    return False
            elif abs(oval[0] - top) > 2:
                return False
    return True


def _upright(gray):
    from PIL import Image

    # Separate slanted stems on the analysis copy only, preserving heights.
    return gray.transform(
        (gray.width + math.ceil(0.18 * gray.height), gray.height),
        Image.Transform.AFFINE,
        (1, -0.18, 0, 0, 1, 0),
        fillcolor=255,
    )


def _oval_warning(frame, token, double):
    gray = frame.convert("L")
    return _mismatched_ovals(gray, token, double) or _mismatched_ovals(
        _upright(gray), token, double
    )


def flag_digit_shapes(image, layout, text, checks):
    """Refine digit warnings from printed shapes without changing the OCR."""
    counts = Counter(_TERM.findall(text))
    _keep_confirmed_codes(image, layout, text, counts, checks)
    flagged = {c["text"] for c in checks}
    occurrences = Counter(t for row in layout for t in _TERM.findall(row["text"]))
    lines = set(text.splitlines())
    budget = 32
    for row in layout:
        token = row["text"]
        if token in flagged or counts[token] != 1 or occurrences[token] != 1:
            continue
        pairs = []
        double = re.fullmatch(r"[A-Za-z]{1,25}00[a-z]{1,12}[0-9]{2,12}", token)
        if re.fullmatch(r"[A-Za-z]{2,36}[0-9]{3,16}", token):
            pairs = [
                (token.index(c), i)
                for i, c in enumerate(token)
                if c in "0185" and token.index(c) != i
            ]
            if not pairs:
                continue
        elif token not in lines or not (
            (double and token.count("0") > 2)
            or re.fullmatch(r"[A-Za-z]{2,36}[lI]o1", token)
        ):
            continue
        rect = _pixels(row, image.size)
        if not rect:
            continue
        l, t, r, b = rect
        if not 20 <= b - t <= 256 or not b - t < r - l <= 2048:
            continue
        frame = image.crop(rect)
        mismatch = (
            _different_shapes(frame, token, pairs)
            if pairs
            else _oval_warning(frame, token, double)
        )
        if mismatch:
            evidence = "digitShapes" if pairs or double else "letterHeight"
            checks.append(
                {"text": token, "reason": "ambiguousCode", "evidence": evidence}
            )
            flagged.add(token)
        budget -= 1
        if budget == 0:
            break
