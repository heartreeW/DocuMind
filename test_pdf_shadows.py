"""PDF illustration backgrounds must not suppress real OCR regions."""

import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf as pdf
from PIL import Image, ImageDraw, ImageFilter

from convert import convert
from pdf_shadows import is_label_shadow


def png(image):
    stream = io.BytesIO()
    image.save(stream, "PNG")
    return stream.getvalue()


def soft_box():
    mask = Image.new("L", (160, 100))
    ImageDraw.Draw(mask).rounded_rectangle((22, 17, 137, 82), radius=8, fill=128)
    return mask.filter(ImageFilter.GaussianBlur(3))


class LabelShadows(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "layers.pdf"

    def build(self, *, label=True, fill=True, rotate=False, with_text=False):
        with pdf.open() as doc:
            page = doc.new_page()
            page.insert_text((30, 26), "Illustration")
            for i in range(3):
                x = 40 + 112 * i
                alpha = soft_box()
                ink = Image.new("RGB", alpha.size)
                if with_text and i == 0:
                    # Printed entirely in the mask with the same flat RGB as
                    # the next image. Matching the RGB bytes is insufficient.
                    ImageDraw.Draw(alpha).text((60, 35), "127", fill=0)
                if with_text and i == 2:
                    ImageDraw.Draw(ink).text((60, 35), "451", fill="white")
                page.insert_image(
                    (x, 75, x + 48, 105), stream=png(ink), mask=png(alpha)
                )
                page.draw_rect(
                    (x + 5, 79, x + 43, 101), fill=(0.5, 0.6, 0.7) if fill else None
                )
                if label:
                    page.insert_text((x + 13, 94), "C" + str(i), fontsize=8)
            if rotate:
                page.set_rotation(90)
            doc.save(self.path)

    def read(self, name, *, mode="auto", provider="local", structure=True, value=""):
        out = self.root / name / "export/1"
        out.mkdir(parents=True)
        cfg = {
            "mode": mode,
            "name": self.path.name,
            "provider": provider,
            "ocr": True,
            "native": True,
            "extract": True,
            "structure": structure,
            "lang": 1,
        }
        with (
            patch("convert.recognize", return_value=value) as ocr,
            patch("convert.diagnose", return_value=None),
        ):
            convert(self.path, out, cfg)
        self.out = out
        self.md = (out / "document.md").read_text(encoding="utf-8")
        self.report = json.loads((out / "report.json").read_bytes())
        self.images = self.report["images"]
        return [call.args[0]["provider"] for call in ocr.call_args_list]

    def test_only_automatic_layout_skips_shadows_and_keeps_identical_assets(self):
        self.build()
        self.assertEqual(self.read("auto"), [])
        self.assertEqual(self.report["warnings"], [])
        self.assertEqual(
            [im.get("decorativeShadow", False) for im in self.images],
            [True, True, True, False],
        )
        self.assertEqual(self.images[-1]["status"], "page_reference")
        self.assertEqual(self.md.count("](assets/"), 4)
        for i in range(3):
            self.assertEqual(self.md.count("C" + str(i)), 1)
        original = self.md
        assets = {
            im["path"]: (self.out / im["path"]).read_bytes() for im in self.images
        }
        for mode in ("offline", "custom"):
            self.assertEqual(self.read(mode, mode=mode), ["local"] * 3)
            self.assertEqual(original, self.md)
            self.assertEqual(
                assets,
                {
                    im["path"]: (self.out / im["path"]).read_bytes()
                    for im in self.images
                },
            )
        self.assertEqual(self.read("plain", structure=False), ["local"] * 3)
        self.assertEqual(
            self.read("cloud", mode="custom", provider="openai", value="OK"),
            ["local", "openai"] * 3,
        )

    def test_mask_or_colour_glyphs_still_reach_ocr_and_keep_real_warnings(self):
        self.build(with_text=True)
        self.assertEqual(self.read("empty"), ["local"] * 2)
        self.assertEqual(
            [im["status"] for im in self.images],
            ["unreadable", "skipped", "unreadable", "page_reference"],
        )
        self.assertTrue(self.report["warnings"][0].endswith("× 2"))
        self.assertEqual(self.read("text", value="Visible"), ["local"] * 2)
        self.assertEqual(self.md.count("Visible"), 2)

    def test_shadow_requires_vector_fill_and_visible_native_label(self):
        for option in ({"label": False}, {"fill": False}, {"rotate": True}):
            with self.subTest(option=option):
                self.build(**option)
                self.assertEqual(self.read(next(iter(option))), ["local"] * 3)

    def test_reject_corrupt_flat_irregular_or_misaligned_masks(self):
        self.build()
        with pdf.open(self.path) as doc:
            p = doc[0]
            blocks = p.get_text("dict")["blocks"]
            paths = p.get_drawings()
            block = next(b for b in blocks if b["type"] == 1)
            rgb = Image.open(io.BytesIO(block["image"])).convert("RGB")
            self.assertTrue(is_label_shadow(rgb, block, blocks, paths))
            damaged = soft_box()
            ImageDraw.Draw(damaged).rectangle((10, 40, 14, 48), fill=92)
            for mask in (
                b"",
                b"broken",
                png(damaged),
                png(soft_box().resize((80, 50))),
                png(Image.new("L", rgb.size, 128)),
                png(soft_box().convert("RGB")),
            ):
                self.assertFalse(
                    is_label_shadow(rgb, dict(block, mask=mask), blocks, paths)
                )
            self.assertFalse(
                is_label_shadow(
                    rgb, dict(block, transform=(0, 30, -48, 0, 0, 0)), blocks, paths
                )
            )
            for node in blocks:
                for line in node.get("lines", []):
                    for span in line["spans"]:
                        span["alpha"] = 0
            self.assertFalse(is_label_shadow(rgb, block, blocks, paths))
