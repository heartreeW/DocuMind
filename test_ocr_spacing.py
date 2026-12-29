"""Spacing must be supported by the image, not a list of known phrases."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pymupdf as pdf
from PIL import Image, ImageDraw

from provider import recognize, spaced_line


class SpacingTests(unittest.TestCase):
    def setUp(self):
        self.quad = [[0, 0], [400, 0], [400, 56], [0, 56]]

    def sample(self, text):
        image = Image.new("L", (401, 60), 255)
        draw = ImageDraw.Draw(image)
        x = 8
        for char in text:
            if char != " ":
                draw.rectangle((x, 7, x + 9, 41), fill=20)
            x += 14
        return image

    def test_only_add_missing_spaces(self):
        original = "Invoice total 0145"
        image = self.sample(original)
        for raw in [
            "Invoicetotal0145",
            "Invoice total0145",
            "Invoicetotal 0145",
            original,
        ]:
            self.assertEqual(spaced_line(image, self.quad, raw), original)

    def test_ambiguous_and_non_latin_lines(self):
        for raw in [
            "中文测试 ABC",
            "DocuMind",
            "12.30%",
            "Product0012",
            "Ref-50001",
            "02345001",
        ]:
            self.assertEqual(spaced_line(self.sample(raw), self.quad, raw), raw)
        self.assertEqual(
            spaced_line(self.sample("Code12 3456"), self.quad, "Code123456"),
            "Code123456",
        )
        line = "Readthis"
        image = self.sample("Read this")
        self.assertEqual(spaced_line(image, self.quad, line + "x"), line + "x")
        self.assertEqual(
            spaced_line(image, [[0, 0], [400, 16], [400, 56], [0, 40]], line), line
        )
        ImageDraw.Draw(image).rectangle((60, 7, 80, 41), fill=130)
        self.assertEqual(spaced_line(image, self.quad, line), line)

    def test_text_and_layout_match(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "line.jpg"
            with pdf.open() as doc:
                page = doc.new_page(width=600, height=250)
                page.insert_text((45, 125), "Review total 3520", fontsize=34)
                path.write_bytes(
                    page.get_pixmap(matrix=pdf.Matrix(2, 2)).tobytes(
                        "jpeg", jpg_quality=80
                    )
                )
            quad = [[75, 175], [700, 175], [700, 268], [75, 268]]
            layout = []
            with (
                patch("provider.sys.platform", "win32"),
                patch("provider.windows_ocr") as factory,
            ):
                factory.return_value.return_value = (
                    [(quad, "Reviewtotal3520", 0.98)],
                    None,
                )
                result = recognize({"provider": "local"}, path, layout=layout)
            self.assertEqual(result, "Review total 3520")
            self.assertEqual(layout[0]["text"], result)
