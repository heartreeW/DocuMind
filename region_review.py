"""On-demand, local-only comparison of a user-selected image region."""

import math
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageOps

from fidelity import amounts
from provider import rapid_text, recognize


def region_image(path, rectangle):
    if (
        not isinstance(rectangle, list)
        or len(rectangle) != 4
        or any(type(v) not in (float, int) or not 0 <= v <= 1 for v in rectangle)
    ):
        raise ValueError()
    l, t, r, b = rectangle
    with Image.open(path) as src:
        if src.width * src.height > 24_000_000:
            raise ValueError()
        page = ImageOps.exif_transpose(src)
        width, height = page.size
        bounds = (
            math.floor(l * width),
            math.floor(t * height),
            math.ceil(r * width),
            math.ceil(b * height),
        )
        if min(bounds[2] - bounds[0], bounds[3] - bounds[1]) < 4:
            raise ValueError()
        return page.crop(bounds).convert("RGB")


def read_region(path, rect, folder):
    """Keep failures independent and never forward a provider profile or key."""
    selection = region_image(path, rect)
    readings = []
    with TemporaryDirectory(dir=folder) as scratch:
        image = Path(scratch) / "selection.png"

        def read(name, frame, engine):
            frame.save(image)
            try:
                value = engine(image).strip()
            except Exception:  # noqa: BLE001 - a single native engine may not be available
                return
            if value and len(value) <= 40000:
                readings.append(
                    {"engine": name, "text": value, "numbers": amounts(value)}
                )

        regular = selection.copy()
        regular.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
        if max(regular.size) < 720:
            scale = min(4, 720 / max(regular.size))
            regular = regular.resize(
                tuple(round(scale * v) for v in regular.size), Image.Resampling.LANCZOS
            )
        regular = ImageOps.expand(regular, 12, fill=regular.getpixel((1, 1)))
        if sys.platform == "darwin":
            read("Apple Vision", regular, lambda p: recognize({"provider": "local"}, p))
            read("RapidOCR", regular, rapid_text)
        else:
            read("RapidOCR", regular, rapid_text)
            enlarged = ImageOps.autocontrast(regular.convert("L")).convert("RGB")
            zoom = min(2, 3000 / max(regular.size))
            enlarged = enlarged.resize(
                tuple(round(v * zoom) for v in regular.size), Image.Resampling.LANCZOS
            )
            read("RapidOCR ×2" if zoom == 2 else "RapidOCR +", enlarged, rapid_text)
    if not readings:
        raise ValueError()
    return {
        "readings": readings,
        "numbersDiffer": len(readings) > 1
        and readings[0]["numbers"] != readings[1]["numbers"],
    }
