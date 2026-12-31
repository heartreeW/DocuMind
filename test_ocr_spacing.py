"""Spacing must be supported by the image, not a list of known phrases."""

import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pymupdf as pdf
from PIL import Image, ImageDraw

from fidelity import OcrMarks, review_fragments
from provider import code_evidence, rapid_text, recognize, single_line, spaced_line


class SpacingTests(unittest.TestCase):
    def strip(self, second=120, down=0):
        image = Image.new("L", (340, 120), 255)
        draw = ImageDraw.Draw(image)
        boxes = []
        for x, y, word in [(second, 30 + down, "Station"), (20, 30, "North")]:
            draw.rectangle((x, y, x + 74, y + 30), fill=0)
            boxes.append(([(x, y), (x + 74, y), (x + 74, y + 30), (x, y + 30)], word))
        return image, boxes

    def test_single_line_sorted_once_in_text_and_layout(self):
        image, rows = self.strip()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "station.png"
            image.save(path)
            layout = []
            with (
                patch("provider.sys.platform", "win32"),
                patch("provider.windows_ocr") as engine,
            ):
                engine.return_value.return_value = (rows, None)
                result = recognize({"provider": "local"}, path, layout=layout)
        self.assertEqual(result, "North Station")
        self.assertEqual([b["text"] for b in layout], [result])
        self.assertEqual(layout[0]["bounds"], [20 / 340, 30 / 120, 194 / 340, 60 / 120])

    def test_clipped_rotated_boxes_are_normalized_and_serializable(self):
        rows = [
            ([(-4, -2), (81, 4), (78, 32), (1, 26)], "Alpha", 0.99),
            ([(90, 58), (205, 52), (198, 95), (98, 101)], "Beta", 0.99),
        ]
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("provider.windows_ocr") as engine,
        ):
            path = Path(tmp) / "labels.png"
            Image.new("L", (200, 100), 255).save(path)
            engine.return_value.return_value = (rows, None)
            boxes = []
            self.assertEqual(rapid_text(path, layout=boxes), "Alpha\nBeta")
        self.assertEqual(
            [box["bounds"] for box in boxes],
            [[0.0, 0.0, 81 / 200, 32 / 100], [90 / 200, 52 / 100, 1.0, 1.0]],
        )
        self.assertTrue(all(type(v) is float for box in boxes for v in box["bounds"]))
        self.assertEqual(json.loads(json.dumps(boxes, allow_nan=False)), boxes)

    @staticmethod
    def identifier(text, tilt=4):
        with pdf.open() as doc:
            page = doc.new_page(width=650, height=150)
            page.insert_text((30, 90), text, fontname="cour", fontsize=34)
            data = page.get_pixmap(matrix=pdf.Matrix(2, 2)).tobytes(
                "jpeg", jpg_quality=88
            )
        image = Image.open(io.BytesIO(data))
        ink = image.convert("L").point([255] * 165 + [0] * 91)
        x, y, r, b = ink.getbbox()
        return image, [
            (x - 7, y - 5),
            (r + 7, y - 5 - tilt),
            (r + 7, b + 6),
            (x - 7, b + 6 + tilt),
        ]

    @patch("provider.reread_strip")
    def test_same_printed_one_can_have_a_different_antialiased_edge(self, read):
        # The two ones in this print fall on different subpixel boundaries.
        # Matching the complete native masks avoids stretching a thin stroke.
        image, quad = self.identifier("Invoice101")
        self.assertEqual(code_evidence(image, quad, "Invoicel01"), "matchingGlyph")
        # Alignment at the first threshold cannot borrow a resized match
        # at the second. At least one method must independently pass both.
        mask = Image.new("L", (140, 40), 255)
        draw = ImageDraw.Draw(mask)
        for i in range(len("Cart101")):
            x = 20 * i + 3
            draw.rectangle((x, 6, x + 9, 31), fill=0)
        draw.rectangle((83, 6, 87, 22), fill=135)
        bounds = [(0, 0), (139, 0), (139, 39), (0, 39)]
        with patch("provider.aligned_glyph", side_effect=(True, False)):
            self.assertIsNone(code_evidence(mask, bounds, "Cartl01"))
        for label in ("Invoicel01", "InvoiceI01", "DataCenterl01"):
            image, quad = self.identifier(label)
            self.assertIsNone(code_evidence(image, quad, label))
        read.assert_not_called()

    @patch("provider.reread_strip")
    def test_small_detector_tilt_allows_only_corroborated_suggestions(self, read):
        image, quad = self.identifier("Book411")
        self.assertEqual(code_evidence(image, quad, "Bo0k411"), "matchingGlyph")
        image, quad = self.identifier("Book411", tilt=10)
        self.assertIsNone(code_evidence(image, quad, "Bo0k411"))
        # Both zeros in this deliberately mixed code are genuine. Even an
        # erroneous second reading should not override that visual evidence.
        image, quad = self.identifier("Bo0k410")
        read.return_value = "Book410"
        self.assertIsNone(code_evidence(image, quad, "Bo0k410"))
        read.assert_not_called()

    def test_ambiguous_identifier_suffix_is_warned_but_never_replaced(self):
        for word in ("OrderI0l", "Shipl0I", "ReceiptI0I"):
            marks = OcrMarks()
            body = f"Check {word}"
            checks = review_fragments(body)
            self.assertEqual(marks.resolve(marks.mark(body, checks)), body)
            self.assertEqual(
                checks, [{"text": word, "reason": "ambiguousCode", "offsets": [6]}]
            )
        self.assertFalse(review_fragments("Order101 0101 Robot1 Foo001"))

    @patch("provider.reread_strip")
    def test_conflicting_printed_digit_blocks_a_false_second_read(self, read):
        for word in ("Reportl01", "Invoicel01", "Ticketl011"):
            with self.subTest(word=word):
                image, quad = self.identifier(word)
                read.return_value = word.replace("l0", "10")
                self.assertIsNone(code_evidence(image, quad, word))
        read.assert_not_called()

    @patch("provider.windows_ocr")
    def test_ambiguous_code_remains_unchanged_in_text_and_layout(self, factory):
        image, quad = self.identifier("Book411")
        factory.return_value.return_value = ([(quad, "Bo0k411", 0.97)], None)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "label.png"
            image.save(path)
            boxes = []
            self.assertEqual(rapid_text(path, layout=boxes), "Bo0k411")
            self.assertEqual(rapid_text(path), "Bo0k411")
        self.assertEqual(boxes[0]["text"], "Bo0k411")
        self.assertEqual(boxes[0]["codeEvidence"], "matchingGlyph")
        self.assertEqual(factory.return_value.call_count, 2)

    def test_do_not_join_columns_rows_or_diagrams(self):
        for x, dy in [(230, 0), (120, 35), (120, 15), (97, 0)]:
            self.assertIsNone(single_line(*self.strip(x, dy)))
        image, rows = self.strip()
        for s in ["東京", "A-001", "→"]:
            self.assertIsNone(single_line(image, [(rows[0][0], s), rows[1]]))
        self.assertIsNone(
            single_line(image, [(rows[0][0], "123"), (rows[1][0], "Unit4")])
        )
        ImageDraw.Draw(image).line((15, 80, 260, 80), fill=0)
        self.assertIsNone(single_line(image, rows))

    def overlapping(self):
        image, rows = self.strip()
        # Left and right detections each extend into the neighbouring word.
        return image, [
            ([(88, 30), (197, 30), (197, 60), (88, 60)], "H Station"),
            ([(20, 30), (106, 30), (106, 60), (20, 60)], rows[1][1]),
        ]

    @patch("provider.windows_ocr")
    def test_overlapping_words_require_two_agreeing_reads(self, factory):
        image, rows = self.overlapping()
        engine = factory.return_value
        ok = ([["North Station", 0.99]], None)
        engine.side_effect = [ok, ok]
        self.assertEqual(single_line(image, rows), "North Station")
        self.assertEqual(engine.call_count, 2)
        first, second = engine.call_args_list
        self.assertNotEqual(first.args[0], second.args[0])
        self.assertEqual(first.kwargs, {"use_det": False, "use_cls": False})
        for other in [
            ([["North Station", 0.5]], None),
            ([["North H Station", 0.99]], None),
            (None, None),
            RuntimeError("optional pass failed"),
        ]:
            engine.side_effect = [ok, other]
            self.assertIsNone(single_line(image, rows))

    @patch("provider.windows_ocr")
    def test_overlap_keeps_identifiers_and_requires_clear_word_gap(self, factory):
        image, rows = self.overlapping()
        rows[0] = (rows[0][0], "Room302")
        factory.return_value.return_value = ([["North Ro0m302", 0.999]], None)
        self.assertIsNone(single_line(image, rows))
        factory.return_value.reset_mock()
        ImageDraw.Draw(image).rectangle((90, 36, 130, 50), fill=0)
        self.assertIsNone(single_line(image, rows))
        factory.return_value.assert_not_called()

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
