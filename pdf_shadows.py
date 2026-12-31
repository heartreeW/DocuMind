"""Recognize the soft drop shadow *behind* a native PDF diagram label."""

import io

from PIL import Image, ImageChops


def _smooth_edges(mask):
    """Every row rises from transparent edges to a single centred plateau."""
    w, h = mask.size
    middle = (w + 1) // 2
    left = mask.crop((0, 0, middle, h))
    right = mask.crop((w - middle, 0, w, h)).transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if ImageChops.difference(left, right).getextrema()[1] > 8:
        return False
    for edge in (left, right):
        if edge.crop((0, 0, 1, h)).getbbox():
            return False
        inner = edge.crop((1, 0, edge.width, h))
        outer = edge.crop((0, 0, edge.width - 1, h))
        if ImageChops.subtract(outer, inner).getbbox():
            return False
    return True


def is_label_shadow(image, block, blocks, drawings):
    """Require both a featureless gradient and a labelled vector box over it.

    A flat black raster alone proves nothing: text can live entirely in its
    soft mask. Any unsupported encoding or ambiguous geometry keeps OCR on.
    """
    import pymupdf as pdf

    alpha = block.get("mask")
    w, h = image.size
    if (
        not alpha
        or not 3 <= len(drawings) < 1500
        or len(blocks) > 2000
        or len(alpha) > 512 * 1024
        or min(w, h) < 32
        or max(w, h) > 512
        or image.getextrema() != ((0, 0),) * 3
    ):
        return False
    a, b, c, d, _, _ = block["transform"]
    rect = pdf.Rect(block["bbox"])
    if b or c or not 0 < a <= 72 or not 0 < d <= 48 or rect.is_empty:
        return False
    try:
        with Image.open(io.BytesIO(alpha), formats=["PNG"]) as mask:
            if mask.mode != "L" or mask.size != (w, h) or mask.is_animated:
                return False
            peak = mask.getextrema()[1]
            if (
                not 32 <= peak <= 160
                or sum(bool(n) for n in mask.histogram()) < 24
                or mask.crop((w // 4, h // 4, 3 * w // 4, 3 * h // 4)).getextrema()
                != (peak, peak)
                or not _smooth_edges(mask)
                or not _smooth_edges(mask.transpose(Image.Transpose.TRANSPOSE))
            ):
                return False
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        return False

    boxes = [
        path["rect"]
        for path in drawings
        if path.get("fill") is not None
        and path.get("fill_opacity") == 1
        and path["rect"] in rect
        and path["rect"].get_area() >= 0.5 * rect.get_area()
    ]
    return len(boxes) == 1 and any(
        span.get("alpha") == 255
        and span["text"].strip()
        and pdf.Rect(span["bbox"]) in boxes[0]
        for item in blocks
        for line in item.get("lines", ())
        for span in line["spans"]
    )
