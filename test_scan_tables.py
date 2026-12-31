"""Test real rendered rules with deterministic OCR coordinates on both platforms."""

import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image

from check_scan_tables import make_sample, samples
from convert import convert
from scan_tables import _compatible, _panel_lines, ruled_table


def positioned(sample):
    image = Image.open(io.BytesIO(sample.bitmap))
    width = 96 + 170 * len(sample.rows[0])
    y0 = 115 if sample.above else 48
    height = y0 + 52 * len(sample.rows) + (110 if sample.below else 48)
    boxes = [
        {
            "x": (48 + 170 * j + 54) / width,
            "y": (y0 + 52 * i + 26) / height,
            "text": value,
        }
        for i, row in enumerate(sample.rows)
        for j, value in enumerate(row)
        if value
    ]
    if sample.above:
        boxes.insert(0, {"x": 0.42, "y": 0.09, "text": sample.above})
    if sample.below:
        boxes.append({"x": 0.32, "y": 0.92, "text": sample.below})
    return image, boxes


class ScanTableTests(unittest.TestCase):
    def test_detect_from_image_not_text_spacing(self):
        for sample in samples():
            with self.subTest(sample.name):
                image, boxes = positioned(sample)
                read = Mock(side_effect=AssertionError("unexpected extra read"))
                table = ruled_table(image, boxes[::-1], read)
                self.assertEqual(bool(table), sample.table)
                if table:
                    self.assertEqual(table.cells, list(map(list, sample.rows)))
                    self.assertEqual(
                        table.before, [sample.above] if sample.above else []
                    )
                    self.assertEqual(
                        table.after, [sample.below] if sample.below else []
                    )
                    self.assertEqual(table.retries, 0)
                    self.assertEqual(table.details()["rows"], len(sample.rows))
                    self.assertLessEqual(sum(table.region[::2]), 1.00001)
                    self.assertIn("| --- |", table.markdown())
                    self.assertEqual(
                        table.markdown()
                        .splitlines()
                        .count("|" + " --- |" * len(sample.rows[0])),
                        1,
                    )

    def test_missing_column_is_not_a_blank(self):
        image, boxes = positioned(make_sample("blank"))
        del boxes[4]
        self.assertIsNone(ruled_table(image, boxes))
        read = Mock(side_effect=["Notebook", "24", "125.00"])
        # A numeric value that was absent in the full pass needs manual review.
        self.assertIsNone(ruled_table(image, boxes, read))
        self.assertEqual(read.call_count, 3)

    def test_fused_tokens_rechecked_without_altering_prices(self):
        image, boxes = positioned(make_sample("prices"))
        boxes[3:6] = [{"x": 0.4, "y": boxes[4]["y"], "text": "Notebook 24 125.00"}]
        for price in ("125.01", "12500", "125.00", "125.00\nextra", ""):
            read = Mock(side_effect=["Notebook", "24", price])
            found = ruled_table(image, boxes, read)
            self.assertEqual(bool(found), price == "125.00")
            if found:
                self.assertEqual(found.retries, 3)
                self.assertIn("| Notebook | 24 | 125.00 |", found.markdown())

    def test_amount_tokens_and_headers_are_preserved(self):
        for a, b in [
            (["24125"], ["24", "125"]),
            (["-120"], ["120"]),
            (["A01"], ["AB01"]),
            (["1.20"], ["1.2"]),
            (["12:45"], ["12", "45"]),
        ]:
            self.assertFalse(_compatible(a, b))
        self.assertTrue(_compatible(["日 時間 場所"], ["日にち", "時間", "場所"]))
        image, boxes = positioned(make_sample("escape"))
        boxes[0]["text"] = r"Name | ID\Ref"
        self.assertIn(r"Name \| ID\\Ref", ruled_table(image, boxes).markdown())

    def test_border_or_overlapping_text_requires_verification(self):
        image, boxes = positioned(make_sample("unsafe"))
        self.assertIsNone(ruled_table(image, boxes + [boxes[3]]))
        self.assertIsNone(ruled_table(image, [dict(boxes[0], y=48 / 304), *boxes[1:]]))
        self.assertIsNone(ruled_table(image, [dict(boxes[0], x=0.01), *boxes[1:]]))
        self.assertIsNone(ruled_table(image, [dict(boxes[0], x=218 / 606), *boxes[1:]]))

    def test_panels_recover_only_corroborated_missing_labels(self):
        gray = np.full((850, 750), 255, dtype=np.uint8)
        cards = []
        for i, left in enumerate([50, 270, 490]):
            gray[160:261, left : left + 200] = 248
            gray[170:203, left + 82 : left + 118] = 45
            for j, word in enumerate(["A", "Title", "Detail"]):
                cards.append(
                    {
                        "text": word + chr(65 + i),
                        "x": (left + 100) / 750,
                        "y": (160 + [22, 68, 88][j]) / 850,
                    }
                )

        def band(a, b):
            return [dict(v, y=(v["y"] * 850 - a) / (b - a)) for v in cards]

        partial = cards[:-2]
        result = _panel_lines(gray, 400, partial, band)
        self.assertEqual(result, ([b["text"] for b in cards], 2))

        def inconsistent(a, b):
            rows = band(a, b)
            if a < 100:
                rows[-1]["text"] = "Different"
            return rows

        self.assertIsNone(_panel_lines(gray, 400, partial, inconsistent))
        cards[-1]["text"] = "Amount101"
        self.assertIsNone(_panel_lines(gray, 400, partial, band))
        gray[160:261, 50:250] = 248
        self.assertIsNone(
            _panel_lines(gray, 400, partial, Mock(side_effect=AssertionError()))
        )

    def test_automatic_mode_and_explicit_opt_out(self):
        sample = make_sample("test")
        _, boxes = positioned(sample)

        def recognize(cfg, path, *, layout):
            self.assertEqual(cfg["provider"], "local")
            layout.extend(boxes)
            return "\n".join(v["text"] for v in boxes)

        for mode, structure, expected in [
            ("auto", True, True),
            ("offline", True, True),
            ("auto", False, False),
            ("faithful", True, False),
        ]:
            with (
                self.subTest(mode=mode, structure=structure),
                TemporaryDirectory() as d,
            ):
                path = Path(d) / sample.filename
                path.write_bytes(sample.bitmap)
                out = Path(d) / "output" / "1"
                out.mkdir(parents=True)
                with patch("convert.recognize", side_effect=recognize):
                    convert(
                        path,
                        out,
                        {"mode": mode, "name": path.name, "structure": structure},
                    )
                md = (out / "document.md").read_text(encoding="utf8")
                report = json.loads((out / "report.json").read_bytes())
                self.assertEqual("| Product |" in md, expected)
                self.assertEqual("table" in report["images"][0], expected)
                if mode == "auto" and structure:
                    self.assertEqual(
                        report["classification"]["documentType"], "docTable"
                    )
                self.assertEqual((out / "assets/1.png").read_bytes(), sample.bitmap)
