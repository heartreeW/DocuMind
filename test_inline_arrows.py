"""Check geometric arrow evidence without an OCR model or platform fonts."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image, ImageDraw

from convert import convert
from fidelity import OcrMarks
from scan_arrows import inline_checks, printed_arrow


def fixture(text="Start - Store", symbol="→", center=120):
    image = Image.new("L", (240, 60), 245)
    draw = ImageDraw.Draw(image)
    for x in (16, 35, 54, 73, 155, 174, 193, 212):
        draw.rectangle((x, 20, x + 10, 40), fill=20)
    direction = -1 if symbol == "←" else 1
    if symbol in ("→", "←", "-", "+", "⇒", "x", "↔", "tee"):
        draw.line((center - 12, 30, center + 12, 30), fill=113)
    if symbol in ("→", "←", "↔", "x"):
        draw.line(
            [
                (center + 6 * direction, 24),
                (center + 12 * direction, 30),
                (center + 6 * direction, 36),
            ],
            fill=45,
        )
    if symbol == "↔":
        draw.line([(center - 6, 24), (center - 12, 30), (center - 6, 36)], fill=45)
    if symbol in ("+", "x", "tee"):
        x = center if symbol != "tee" else center + 12
        draw.line((x, 24, x, 36), fill=45)
    if symbol == "⇒":
        draw.line((center - 12, 33, center + 12, 33), fill=45)
    if symbol == ">":
        draw.line([(center - 5, 25), (center, 30), (center - 5, 35)], fill=12)
    row = {"text": text, "x": 0.5, "y": 0.5, "bounds": [0.04, 0.25, 0.96, 0.75]}
    return image, [row]


class InlineArrowTests(unittest.TestCase):
    def test_patches_require_confirmation_and_match_only_the_full_row(self):
        for symbol in ("→", "←"):
            image, boxes = fixture(symbol=symbol)
            line = boxes[0]["text"]
            text = "📁 " + line + " in a paragraph  \n" + line + "  \nNext"
            hints = inline_checks(image, boxes, text, [])
            self.assertEqual(len(hints), 1)
            self.assertEqual(hints[0]["suggestion"], f"Start {symbol} Store")
            self.assertEqual(hints[0]["arrow"], symbol)
            self.assertIn("region", hints[0])
            self.assertIn("rect", hints[0])
            marks = OcrMarks()
            actual = marks.resolve(line + "\n" + marks.mark(text, hints))
            self.assertEqual(actual, line + "\n" + text)
            self.assertEqual(hints[0]["offsets"], [actual.rindex(line) + 1])

    def test_no_negative_range_code_or_unplaced_suggestion(self):
        for line in (
            "Start -11 Store",
            "First - £USD",
            "Start − Store",
            "Alpha-Store Test",
            "备份 一 归档",
            "Start Store",
            "A - B - C",
            "Click - Continue with multiple paragraphs",
        ):
            with self.subTest(line=line):
                image, boxes = fixture(line)
                hints = inline_checks(image, boxes, line, [])
                self.assertTrue(hints)
                self.assertNotIn("suggestion", hints[0])
        image, boxes = fixture(center=95)
        ImageDraw.Draw(image).rectangle((71, 20, 83, 40), fill=245)
        self.assertNotIn(
            "suggestion", inline_checks(image, boxes, "Start - Store", [])[0]
        )

    def test_require_unique_plain_line_and_bounds(self):
        image, boxes = fixture()
        for body in (
            "Start - Store\nStart - Store",
            "    Start - Store",
            "Start - Stored",
            "| Start - Store |",
            "~~~\nStart - Store\n~~~",
        ):
            self.assertEqual(inline_checks(image, boxes, body, []), [])
        for layout in (
            boxes * 2,
            [dict(boxes[0], bounds=None)],
            [dict(boxes[0], bounds=[0, 0.5, 1, float("nan")])],
        ):
            self.assertEqual(inline_checks(image, layout, "Start - Store", []), [])
        self.assertEqual(
            inline_checks(image, boxes, "Start - Store", [{"text": "Store"}]), []
        )
        for line in (
            "Start → Store",
            "Store ← Start",
            "| Start - Store |",
            "[Start - Store](link)",
        ):
            self.assertEqual(
                inline_checks(image, [dict(boxes[0], text=line)], line, []), []
            )

    def test_reject_symbols_and_multiple_glyphs(self):
        for symbol in ("-", ">", "+", "x", "⇒", "↔", "tee", " "):
            with self.subTest(symbol=symbol):
                self.assertIsNone(printed_arrow(fixture(symbol=symbol)[0]))
        image = fixture()[0]
        pair = Image.new("L", (image.width * 2, image.height))
        pair.paste(image)
        pair.paste(image, (image.width, 0))
        self.assertIsNone(printed_arrow(pair))

    def test_service_marks_only_structured_local_ocr(self):
        im, boxes = fixture()
        raw = boxes[0]["text"]

        def read(_cfg, _path, *, layout):
            layout.extend(boxes)
            return raw

        for mode, structured, expected in [
            ("auto", True, 1),
            ("offline", True, 1),
            ("faithful", True, 0),
            ("auto", False, 0),
        ]:
            with (
                self.subTest(mode=mode, structure=structured),
                TemporaryDirectory() as d,
            ):
                path = Path(d) / "sample.png"
                im.save(path)
                out = path.parent / "export/1"
                out.mkdir(parents=True)
                with patch("convert.recognize", side_effect=read):
                    convert(
                        path,
                        out,
                        {"name": path.name, "mode": mode, "structure": structured},
                    )
                md = (out / "document.md").read_text(encoding="utf8")
                info = json.loads((out / "report.json").read_bytes())["images"][0]
                self.assertEqual(info["text"], raw)
                self.assertIn(raw, md)
                self.assertNotIn("→", md)
                self.assertEqual(len(info["checks"]), expected)
                if expected:
                    self.assertEqual(info["checks"][0]["offsets"], [md.index(raw)])
