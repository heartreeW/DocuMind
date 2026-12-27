"""Synthetic PDF cases for the page boundary and scan handling rules."""

import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf as pdf
from PIL import Image, ImageDraw

from convert import convert
from inspection import inspect_file

HEADER = ("Code", "Item", "Amount")
A = ("01", "Alpha", "1,200")
B = ("02", "Beta", "8.6%")
C = ("03", "Gamma", "900")


def grid(page, rows, top, left=40):
    for i in range(len(rows) + 1):
        page.draw_line((left, top + i * 30), (left + 450, top + i * 30))
    for j in range(4):
        page.draw_line((left + 150 * j, top), (left + 150 * j, top + len(rows) * 30))
    for i, row in enumerate(rows):
        for j, value in enumerate(row):
            page.insert_text(
                (left + 150 * j + 8, top + i * 30 + 18), value, fontsize=10
            )


class LayoutTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.src = self.root / "source.pdf"
        self.pdf = pdf.open()
        self.addCleanup(self.pdf.close)

    def page(self):
        return self.pdf.new_page(width=600, height=800)

    def convert(self, **options):
        self.pdf.save(self.src)
        out = self.root / "export/1"
        out.mkdir(parents=True)
        with patch("convert.recognize", return_value="Total 1O0.5%") as ocr:
            convert(
                self.src, out, {"mode": "faithful", "name": "source.pdf", **options}
            )
        self.ocr = ocr
        self.inventory = inspect_file(self.src)
        self.report = json.loads((out / "report.json").read_text())
        self.events = [item["kind"] for item in self.report["pdfDetails"]]
        return (out / "document.md").read_text()

    def test_header_on_previous_page(self):
        grid(self.page(), [HEADER], 710)
        grid(self.page(), [A, B, C], 45)
        md = self.convert(includeImages=False)
        self.assertIn(
            "| Code | Item | Amount |\n|---|---|---|\n| 01 | Alpha | 1,200 |", md
        )
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertEqual(self.inventory["tables"], 1)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        self.assertEqual(self.report["pdfDetails"][1]["rows"], 3)
        for entry in self.report["pdfDetails"]:
            self.assertEqual(md.splitlines()[entry["line"] - 1], entry["anchor"])
            self.assertGreater(entry["region"][2], 0)
        self.assertTrue(md.endswith("| 03 | Gamma | 900 |"))
        self.ocr.assert_not_called()

    def test_repeated_header(self):
        grid(self.page(), [HEADER, A], 680)
        grid(self.page(), [HEADER, B], 65)
        md = self.convert()
        self.assertEqual(md.count("| Code |"), 1)
        self.assertIn("| 01 | Alpha | 1,200 |\n| 02 | Beta | 8.6% |", md)
        self.assertEqual(self.report["pdfDetails"][1]["page"], 2)
        self.assertEqual(self.inventory["tables"], 1)

    def test_separate_data_only_page_keeps_first_row_as_data(self):
        grid(self.page(), [HEADER], 690)
        grid(self.page(), [A, B], 40)
        md = self.convert(joinTables=False)
        self.assertIn("|---|---|---|\n| 01 | Alpha | 1,200 |", md)
        self.assertNotIn("pdfJoined", self.events)

    def test_join_can_be_disabled(self):
        grid(self.page(), [HEADER, A], 680)
        grid(self.page(), [HEADER, B], 65)
        md = self.convert(joinTables=False)
        self.assertEqual(md.count("| Code |"), 2)
        self.assertNotIn("pdfJoined", self.events)

    def test_same_values_on_three_pages(self):
        grid(self.page(), [HEADER, A], 680)
        grid(self.page(), [HEADER] + [A] * 21, 40)
        grid(self.page(), [HEADER, A], 60)
        md = self.convert()
        self.assertEqual(md.count("| Code |"), 1)
        self.assertEqual(md.count("| 01 | Alpha |"), 23)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined", "pdfJoined"])
        self.assertEqual(
            self.report["pdfDetails"][2]["line"] - self.report["pdfDetails"][1]["line"],
            21,
        )

    def test_changed_columns_remain_separate(self):
        grid(self.page(), [HEADER, A], 680)
        grid(self.page(), [HEADER, B], 65, left=60)
        md = self.convert()
        self.assertEqual(md.count("| Code |"), 2)
        self.assertNotIn("pdfJoined", self.events)

    def test_heading_breaks_continuation(self):
        grid(self.page(), [HEADER, A], 680)
        p = self.page()
        p.insert_text((40, 30), "Second section")
        grid(p, [HEADER, B], 65)
        md = self.convert()
        self.assertEqual(md.count("| Code |"), 2)
        self.assertIn("Second section", md)
        self.assertNotIn("pdfJoined", self.events)

    def test_distinct_headers(self):
        grid(self.page(), [HEADER, A], 680)
        grid(self.page(), [("Code", "Item", "Price"), B], 65)
        md = self.convert()
        self.assertIn("| Code | Item | Price |", md)
        self.assertNotIn("pdfJoined", self.events)

    def add_scan(self):
        page = self.page()
        page.insert_text((25, 27), "Invoice 2026")
        img = Image.new("RGB", (540, 680), "white")
        ImageDraw.Draw(img).text((80, 170), "Total 100.5%", fill="black")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        page.insert_image((30, 60, 570, 740), stream=buf.getvalue())
        return page

    def test_mixed_scan(self):
        self.add_scan()
        md = self.convert()
        self.ocr.assert_called_once()
        self.assertIn("Invoice 2026", md)
        self.assertIn("Total 1O0.5%", md)
        self.assertEqual(self.inventory["pdfMixed"], 1)
        self.assertEqual(self.events, ["pdfMixed"])
        self.assertEqual(
            self.report["images"][0]["checks"][0]["reason"], "ambiguousNumber"
        )

    def test_native_body_is_not_an_extra_scan(self):
        self.add_scan().insert_text((100, 200), "Actual text in body")
        md = self.convert()
        self.ocr.assert_not_called()
        self.assertIn("Actual text in body", md)
        self.assertNotIn("pdfMixed", self.events)

    def test_aligned_columns(self):
        self.check_columns(0)

    def test_staggered_columns(self):
        self.check_columns(14)

    def check_columns(self, shift):
        page = self.page()
        for n in range(4):
            for side, x in (("Left", 40), ("Right", 320)):
                page.insert_text(
                    (x, 80 + n * 60 + (shift if x == 320 else 0)),
                    f"{side} paragraph {n} of the report.",
                    fontsize=10,
                )
        md = self.convert()
        self.assertLess(md.index("Left paragraph 3"), md.index("Right paragraph 0"))
        self.assertIn("pdfColumns", self.events)
