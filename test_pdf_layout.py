"""Synthetic PDF cases for the page boundary and scan handling rules."""

import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf as pdf
from PIL import Image, ImageDraw

from convert import ImageBudget, convert
from inspection import inspect_file
from pdf_layout import block_text, layout_order, page_grids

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


def borderless(page, rows, top):
    # The PDF stream is column-major. Last column is right-aligned.
    for col in (2, 0, 1):
        for i, row in enumerate(rows):
            value = row[col]
            if value:
                x = (52, 186, 466 - pdf.get_text_length(value, fontsize=10))[col]
                page.insert_text((x, top + 24 * i), value, fontsize=10)


def cards(page, *, missing_badge=False, amounts=False):
    for j in range(4):
        x = 98 + j * 130
        page.draw_rect((x - 60, 100, x + 60, 180), radius=0.08, fill=(0.9, 0.9, 0.9))
        if not missing_badge or j:
            page.draw_circle((x, 117), 12, fill=(0.2, 0.4, 0.6))
        for y, text in (
            (120, chr(ord("A") + j)),
            (143, f"Task {j}"),
            (165, str(700 + j) if amounts else f"Explanation {j}"),
        ):
            page.insert_text(
                (x - pdf.get_text_length(text, fontsize=10) / 2, y), text, fontsize=10
            )


def nested(page, top, name="Revenue", blank=False):
    # Region spans all three header rows, Revenue spans three columns,
    # FY25 spans two columns. One body label also spans two records.
    for row in range(6):
        y = top + row * 30
        page.draw_line((160 if row in (1, 2, 4) else 40, y), (520, y))
    for j, start in enumerate((0, 0, 2, 1, 0)):
        x = 40 + j * 120
        page.draw_line((x, top + start * 30), (x, top + 150))
    for i, row in enumerate(
        (
            ("Region", name, "", ""),
            ("", "FY25", "", "FY26"),
            ("", "Q1", "" if blank else "Q2", "Q1"),
            ("East", "1,200", "", "3"),
            ("", "4", "5.2%", "6"),
        )
    ):
        for j, value in enumerate(row):
            if value:
                page.insert_text((48 + j * 120, top + 18 + i * 30), value, fontsize=10)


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

    def convert(self, *, ocr_text="Total 1O0.5%", **options):
        self.pdf.save(self.src)
        out = self.root / "export/1"
        out.mkdir(parents=True)
        with patch("convert.recognize", return_value=ocr_text) as ocr:
            convert(
                self.src, out, {"mode": "faithful", "name": "source.pdf", **options}
            )
        self.ocr = ocr
        self.inventory = inspect_file(self.src)
        self.report = json.loads((out / "report.json").read_text())
        self.events = [item["kind"] for item in self.report["pdfDetails"]]
        return (out / "document.md").read_text()

    def test_repeat_image_warnings_grouped_only_within_a_page(self):
        buf = io.BytesIO()
        Image.new("RGB", (100, 80), "grey").save(buf, format="PNG")
        for count in (3, 1):
            p = self.page()
            p.insert_text((40, 40), "Diagram")
            for i in range(count):
                x = 40 + i * 150
                p.insert_image((x, 70, x + 100, 150), stream=buf.getvalue())
        md = self.convert(mode="auto", ocr_text="", lang=1)
        first, second = self.report["warnings"]
        self.assertIn("Page 1", first)
        self.assertTrue(first.endswith("× 3"))
        self.assertIn("Page 2", second)
        self.assertNotIn("×", second)
        self.assertEqual(md.count("](assets/"), 4)
        self.assertEqual(
            [im["status"] for im in self.report["images"]], ["unreadable"] * 4
        )

    def scan_with_layer(self, text, *, visible=False, full=True):
        p = self.page()
        buf = io.BytesIO()
        Image.new("RGB", (300, 400), "white").save(buf, format="PNG")
        p.insert_image(p.rect if full else (0, 0, 300, 400), stream=buf.getvalue())
        p.insert_text((40, 160), text, render_mode=0 if visible else 3)

    def test_identical_hidden_text_is_emitted_once(self):
        self.scan_with_layer("Order 100\nOrder 100")
        md = self.convert(mode="auto", ocr_text="Order 100\nOrder 100")
        self.assertEqual(md.count("Order 100"), 2)
        self.assertEqual(md.count("](assets/"), 1)
        self.assertEqual(self.report["conflicts"], [])
        self.assertEqual(self.report["warnings"], [])

    def test_sparse_layer_kept_for_comparison_when_rescan_is_richer(self):
        old = "Spring counts on the first chart by region 17"
        new = old + "\nSecond chart and annual totals with all regions shown below 32"
        self.scan_with_layer(old)
        md = self.convert(mode="offline", ocr_text=new)
        self.assertEqual(md.count(old), 1)
        self.assertIn("annual totals", md)
        entry = self.report["conflicts"][0]
        self.assertTrue(entry["pdfLayer"])
        self.assertEqual(entry["candidate"], old)
        self.assertEqual(entry["local"], new)
        self.assertEqual(entry["reasons"], ["pdfUseRescan", "numbers"])

    def test_conflicting_numbers_keep_existing_text_and_both_readings(self):
        self.scan_with_layer("Balance 123.45")
        md = self.convert(mode="auto", ocr_text="Balance 12345", includeImages=False)
        self.assertEqual(md.count("Balance"), 1)
        self.assertNotIn("](assets/", md)
        self.assertIn("123.45", md)
        self.assertNotIn("12345", md)
        entry = self.report["conflicts"][0]
        self.assertEqual(entry["reasons"], ["pdfKeepLayer", "numbers"])
        self.assertEqual(entry["local"], "Balance 12345")

    def test_empty_rescan_preserves_hidden_layer(self):
        self.scan_with_layer("Existing words")
        md = self.convert(mode="auto", ocr_text="")
        self.assertEqual(md.count("Existing words"), 1)
        self.assertTrue(self.report["warnings"])

    def test_faithful_keeps_existing_layer_without_ocr(self):
        self.scan_with_layer("Existing words")
        md = self.convert()
        self.assertEqual(md.count("Existing words"), 1)
        self.ocr.assert_not_called()

    def test_visible_text_and_partial_images_are_not_hidden_scans(self):
        self.scan_with_layer("Visible note", visible=True)
        self.scan_with_layer("Other text", full=False)
        md = self.convert(mode="auto", ocr_text="Inside image")
        self.assertIn("Visible note", md)
        self.assertIn("Other text", md)
        self.assertEqual(md.count("Inside image"), 2)
        self.assertEqual(self.report["conflicts"], [])

    def test_split_numeric_rows_follow_horizontal_position(self):
        page = self.page()
        # Write columns separately. The rightmost figure on each line has
        # a slightly higher baseline, as in a borderless statistical table.
        for x, y, text in (
            (55, 100, "Total"),
            (55, 140, "Subset"),
            (55, 180, "2023"),
            (55, 220, "2024"),
            (245, 180.2, "208"),
            (245, 220.2, "102"),
            (335, 180, "347"),
            (335, 220, "445"),
            (440, 96, "4 500#"),
            (447, 136, "(120)"),
            (430, 179.8, "311"),
            (430, 219.8, "266 800*"),
        ):
            page.insert_text((x, y), text, fontsize=10)
        md = " ".join(self.convert().split())
        self.assertIn("Total 4 500# Subset (120)", md)
        self.assertIn("2023 208 347 311 2024 102 445 266 800*", md)
        self.assertEqual(self.events, [])

    def test_dont_reorder_unrelated_marginal_text(self):
        page = self.page()
        for x, y, text in (
            (55, 100, "Caption"),
            (55, 140, "Body"),
            (55, 180, "End"),
            (440, 96, "12"),
            (440, 136, "Note"),
            (310, 175, "13"),
        ):
            page.insert_text((x, y), text, fontsize=10)
        md = " ".join(self.convert().split())
        self.assertIn("12 Caption Note Body 13 End", md)

    def test_group_card_labels_without_changing_following_table(self):
        page = self.page()
        page.insert_text((40, 70), "Overview")
        cards(page)
        page.insert_text((40, 210), "Comparison")
        grid(page, [HEADER, A, B], 240)
        md = self.convert()
        expected = "\n\n".join(
            f"{name}\nTask {i}\nExplanation {i}" for i, name in enumerate("ABCD")
        )
        self.assertIn("Overview\n\n" + expected + "\n\nComparison", md)
        self.assertEqual(md.count("Task"), 4)
        self.assertEqual(self.events, ["pdfColumns", "pdfTable"])
        self.assertIn(self.report["pdfDetails"][0]["anchor"], md)
        self.assertIn(
            "| Code | Item | Amount |\n|---|---|---|\n| 01 | Alpha | 1,200 |", md
        )
        self.assertEqual(self.inventory["tables"], 1)
        self.ocr.assert_not_called()

    def test_card_row_blocks_preserve_all_native_lines_once(self):
        page = self.page()
        cards(page)
        lines = [
            line
            for b in page.get_text("dict", sort=True)["blocks"]
            for line in b["lines"]
        ]
        blocks = []
        for row in range(3):
            band = lines[row * 4 : row * 4 + 4]
            bounds = pdf.Rect(band[0]["bbox"]) | pdf.Rect(band[-1]["bbox"])
            blocks.append({"type": 0, "bbox": tuple(bounds), "lines": band})
        ordered, _ = layout_order(page, blocks, page.get_drawings(), {})
        self.assertEqual(len(ordered), 4)
        self.assertEqual(block_text(ordered[1][1]), "B\nTask 1\nExplanation 1")
        self.assertCountEqual(
            [id(l) for _, b in ordered for l in b["lines"]], [id(l) for l in lines]
        )

    def test_ambiguous_panels_keep_native_order(self):
        for case in ("missing", "amounts", "connector", "obscured", "outside", "table"):
            with self.subTest(case=case):
                page = self.page()
                cards(page, missing_badge=case == "missing", amounts=case == "amounts")
                if case == "connector":
                    page.draw_line((158, 141), (168, 141))
                if case == "outside":
                    page.insert_text((146, 155), "outside frame")
                blocks = page.get_text("dict", sort=True)["blocks"]
                if case == "obscured":
                    blocks.insert(3, {"type": 1, "bbox": (80, 130, 110, 150)})
                tables = {5} if case == "table" else set()
                ordered, anchor = layout_order(
                    page, blocks, page.get_drawings(), tables
                )
                self.assertIsNone(anchor)
                self.assertEqual(ordered, list(enumerate(blocks)))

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

    def grouped_page(self, extra=False):
        p = self.page()
        p.insert_text((40, 40), "Quarterly counts")
        for y in (60, 105, 165):
            p.draw_line((40, y), (540, y))
        for i in range(6):
            x = 40 + i * 100
            p.draw_line((x, 105 if i in (2, 4) else 60), (x, 165))
        p.insert_text((210, 76), "Spring")
        p.insert_text((410, 76), "Autumn")
        for y, values in (
            (97, ("Area", "New", "Old", "New", "Old")),
            (122, ("West", "52", "", "34", "80")),
            (145, ("East", "21", "65", "", "0")),
        ):
            for i, value in enumerate(values):
                if value:
                    p.insert_text((50 + i * 100, y), value, fontsize=10)
        if extra:
            p.insert_text((177, 122), "note", fontsize=10)
        p.insert_text((40, 195), "Source note")

    def test_grouped_headers_preserve_empty_cells(self):
        self.grouped_page()
        md = self.convert()
        self.assertIn(
            "| Area | Spring / New | Spring / Old | Autumn / New | Autumn / Old |", md
        )
        self.assertIn("| West | 52 |  | 34 | 80 |\n| East | 21 | 65 |  | 0 |", md)
        self.assertEqual(self.events, ["pdfTable"])
        self.assertEqual(self.inventory["tables"], 1)
        self.assertEqual(self.report["pdfDetails"][0]["rows"], 2)
        self.assertLess(md.index("Quarterly counts"), md.index("| Area |"))
        self.assertLess(md.index("| East |"), md.index("Source note"))

    def test_ambiguous_grouped_cells_keep_original_text(self):
        self.grouped_page(extra=True)
        md = self.convert()
        self.assertNotIn("pdfTable", self.events)
        self.assertIn("note", md.split("Source note")[0])
        self.assertIn("52", md)

    def test_nested_headers_preserve_merged_body_and_cross_page_rows(self):
        nested(self.page(), 580)
        nested(self.page(), 50)
        md = self.convert()
        self.assertEqual(
            md.count(
                "| Region | Revenue / FY25 / Q1 | Revenue / FY25 / Q2 | Revenue / FY26 / Q1 |"
            ),
            1,
        )
        self.assertEqual(md.count("| East | 1,200 |  | 3 |\n|  | 4 | 5.2% | 6 |"), 2)
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])

    def test_changed_parent_headers_do_not_join(self):
        nested(self.page(), 580)
        nested(self.page(), 50, name="Cost")
        md = self.convert()
        self.assertIn("Revenue / FY25 / Q2", md)
        self.assertIn("Cost / FY25 / Q2", md)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])

    def test_framed_title_does_not_hide_nested_header_or_merge_new_section(self):
        nested(self.page(), 580)
        page = self.page()
        nested(page, 100)
        for x in (40, 520):
            page.draw_line((x, 70), (x, 100))
        page.draw_line((40, 70), (520, 70))
        page.insert_text((50, 89), "Second section")
        md = self.convert()
        self.assertEqual(md.count("Revenue / FY25 / Q2"), 2)
        self.assertEqual(md.count("Second section"), 1)
        self.assertEqual(md.count("| East | 1,200 |  | 3 |"), 2)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertLess(md.index("Second section"), md.rindex("Revenue / FY25 / Q2"))

    def test_distinct_year_header_does_not_look_like_numeric_data(self):
        grid(self.page(), [("Region", "Sales", "Costs"), ("North", "23", "20")], 680)
        grid(self.page(), [("Region", "2025", "2026"), ("South", "15", "14")], 65)
        md = self.convert()
        self.assertIn(
            "| Region | 2025 | 2026 |\n|---|---|---|\n| South | 15 | 14 |", md
        )
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])

    def test_repeated_year_header_joins_only_adjacent_pages(self):
        header = ("Region", "2025", "2026")
        grid(self.page(), [header, ("North", "23", "20")], 680)
        grid(self.page(), [header, ("South", "15", "14")], 65)
        md = self.convert()
        self.assertEqual(md.count("| Region | 2025 | 2026 |"), 1)
        self.assertIn("| North | 23 | 20 |\n| South | 15 | 14 |", md)
        self.assertEqual(self.inventory["possibleJoins"], 1)

    def test_nonadjacent_selection_preserves_both_headers(self):
        grid(self.page(), [HEADER, A], 680)
        self.page().insert_text((45, 75), "Skipped")
        grid(self.page(), [HEADER, B], 60)
        md = self.convert(pageNumbers=[1, 3])
        self.assertEqual(md.count("| Code | Item | Amount |"), 2)
        self.assertNotIn("Skipped", md)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])

    def test_empty_subheading_is_not_filled_from_its_neighbor(self):
        nested(self.page(), 60, blank=True)
        md = self.convert()
        self.assertNotIn("pdfTable", self.events)
        self.assertEqual(md.count("Revenue"), 1)
        self.assertIn("1,200", md)

    def test_borderless_table_between_paragraphs(self):
        p = self.page()
        p.insert_text((40, 50), "Annual report")
        borderless(p, [HEADER, A, ("02", "A|B", "8.6%"), C], 100)
        p.insert_text((40, 220), "Source note")
        md = self.convert()
        self.assertIn(
            "| Code | Item | Amount |\n|---|---|---|\n| 01 | Alpha | 1,200 |", md
        )
        self.assertIn(r"| 02 | A\|B | 8.6% |", md)
        self.assertLess(md.index("Annual report"), md.index("| Code |"))
        self.assertLess(md.index("| 03 |"), md.index("Source note"))
        self.assertEqual(self.events, ["pdfTable"])
        self.assertEqual(self.inventory["tables"], 1)
        self.ocr.assert_not_called()

    def test_borderless_repeated_header_and_anchors(self):
        borderless(self.page(), [HEADER, A, B, C], 650)
        borderless(self.page(), [HEADER, B, C, A], 60)
        md = self.convert()
        self.assertEqual(md.count("| Code |"), 1)
        self.assertEqual(md.count("| 03 | Gamma | 900 |"), 2)
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        for entry in self.report["pdfDetails"]:
            self.assertEqual(md.splitlines()[entry["line"] - 1], entry["anchor"])

    def test_borderless_rejects_sparse_or_unlabelled_rows_and_prose(self):
        for rows in (
            [HEADER, A, B],
            [A, B, C, A],
            [HEADER, A, B, C, ("04", "", "1")],
            [HEADER, A, B, ("03", "Gamma", "USD")],
            [HEADER, *(("Brief", "Small", "Notes") for _ in range(4))],
        ):
            with self.subTest(rows=rows):
                p = self.page()
                borderless(p, rows, 75)
                self.assertEqual(
                    page_grids(p, p.get_text("dict", sort=True)["blocks"], ruled=False),
                    [],
                )

    def test_indented_headers_do_not_interleave_prose_columns(self):
        p = self.page()
        for x, side in ((40, "Left"), (320, "Right")):
            p.insert_text((x + 58, 70), f"{side} header", fontsize=10)
            for i in range(2):
                p.insert_text(
                    (x, 120 + i * 100),
                    f"{side} section {i} contains a short paragraph.\n"
                    "The following line provides more context.\n"
                    "This is the last sentence.",
                    fontsize=10,
                )
        md = self.convert()
        self.assertLess(md.index("Left section 1"), md.index("Right header"))
        self.assertEqual(md.count("last sentence."), 4)

    def test_dense_diagram_above_columns_and_inline_rule(self):
        p = self.page()
        for i in range(205):
            p.draw_line((60 + i, 20), (60 + i, 70))
        p.draw_line((340, 122), (362, 122))
        self.prose(p, 125, "After")
        md = self.convert()
        self.assertLess(
            md.index("After Left report paragraph 3"), md.index("After Right")
        )

    def test_numbered_margins_do_not_break_tables(self):
        first = self.page()
        grid(first, [HEADER, A], 680)
        first.insert_text((265, 786), "Page 1 of 2", fontsize=9)
        second = self.page()
        second.insert_text((265, 22), "Page 2 of 2", fontsize=9)
        grid(second, [HEADER, B], 65)
        md = self.convert()
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertIn("| 01 | Alpha | 1,200 |\n| 02 | Beta | 8.6% |", md)
        self.assertEqual(md.count("Page 1 of 2"), 1)
        self.assertEqual(md.count("Page 2 of 2"), 1)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])

    def test_numeric_footer_or_mismatched_page_is_preserved(self):
        first = self.page()
        grid(first, [HEADER, A], 680)
        first.insert_text((270, 785), "2026", fontsize=9)
        grid(self.page(), [HEADER, B], 65)
        third = self.page()
        grid(third, [HEADER, A], 680)
        fourth = self.page()
        fourth.insert_text((260, 20), "Page 5 of 6", fontsize=9)
        grid(fourth, [HEADER, B], 65)
        md = self.convert()
        self.assertNotIn("pdfJoined", self.events)
        self.assertIn("2026", md)
        self.assertIn("Page 5 of 6", md)

    def test_three_columns_in_reading_order(self):
        p = self.page()
        p.insert_text(
            (40, 40),
            "A heading spanning the full width of the editorial page",
            fontsize=18,
        )
        for row in range(5):
            for col, label in enumerate(("Left", "Middle", "Right")):
                p.insert_text(
                    (22 + col * 195, 95 + row * 24 + col),
                    f"{label} report paragraph number {row}.",
                    fontsize=9,
                )
        md = self.convert()
        self.assertLess(
            md.index("Left report paragraph number 4"),
            md.index("Middle report paragraph number 0"),
        )
        self.assertLess(
            md.index("Middle report paragraph number 4"),
            md.index("Right report paragraph number 0"),
        )
        self.assertEqual(md.count("report paragraph number"), 15)
        self.assertIn("pdfColumns", self.events)

    def test_column_count_changes_below_full_width_heading(self):
        p = self.page()
        for row in range(5):
            for col, label in enumerate(("One", "Two", "Three")):
                p.insert_text(
                    (22 + col * 195, 80 + row * 24 + col),
                    f"{label} column paragraph number {row}.",
                    fontsize=9,
                )
        p.insert_text(
            (30, 245),
            "Second section spanning the whole width of the page",
            fontsize=18,
        )
        for row in range(4):
            for col, label in enumerate(("Left", "Right")):
                p.insert_text(
                    (28 + col * 300, 300 + row * 28 + col),
                    f"{label} second section line {row} with words",
                    fontsize=11,
                )
        md = self.convert()
        targets = [
            "One column paragraph number 4",
            "Two column paragraph number 0",
            "Three column paragraph number 4",
            "Second section spanning",
            "Left second section line 3",
            "Right second section line 0",
        ]
        order = [md.index(key) for key in targets]
        self.assertEqual(order, sorted(order))

    def test_three_short_numeric_cells_are_not_prose(self):
        p = self.page()
        for row in range(5):
            for col in range(3):
                p.insert_text(
                    (22 + col * 195, 95 + row * 24), f"{row + 1}00.{col}0", fontsize=10
                )
        md = self.convert()
        self.assertLess(md.index("100.20"), md.index("200.00"))
        self.assertNotIn("pdfColumns", self.events)

    def test_repeated_values_have_distinct_page_anchors(self):
        for n in range(12):
            p = self.page()
            p.insert_text((30, 55), "Repeated paragraph for review")
            p.insert_text((30, 85), f"Record {n}")
        md = self.convert(labelLanguage="zh-TW")
        for i, anchor in enumerate(self.report["pageAnchors"], 1):
            self.assertEqual(md.splitlines()[anchor["line"] - 1], anchor["text"])
            self.assertIn(str(i), anchor["text"])
        self.assertEqual(len(self.report["pageAnchors"]), 12)

    def test_render_budget_does_not_expand_remote_quota(self):
        for local, count, size in [
            (False, 100, 1),
            (True, 300, 1),
            (True, 128, 2 * 1024**2),
        ]:
            with self.subTest(local=local, count=count):
                budget = ImageBudget(local)
                for _ in range(count):
                    budget.add(size, True)
                with self.assertRaises(ValueError):
                    budget.add(size, True)

    def test_local_scans_past_one_hundred_pages(self):
        buf = io.BytesIO()
        Image.new("RGB", (110, 65), "white").save(buf, format="PNG")
        for i in range(101):
            p = self.pdf.new_page(width=110, height=65)
            p.insert_image(p.rect, stream=buf.getvalue())
        md = self.convert()
        self.assertEqual(self.ocr.call_count, 101)
        self.assertEqual(self.report["pages"], 101)
        self.assertEqual(len(self.report["pageAnchors"]), 101)
        self.assertIn("assets/101.png", md)

    def test_more_than_one_hundred_embedded_images_still_rejected(self):
        buf = io.BytesIO()
        Image.new("RGB", (42, 42), "white").save(buf, format="PNG")
        p = self.page()
        p.insert_text((35, 25), "Small individual icons")
        for n in range(101):
            x, y = 20 + (n % 10) * 48, 40 + (n // 10) * 50
            p.insert_image(pdf.Rect(x, y, x + 42, y + 42), stream=buf.getvalue())
        with self.assertRaises(ValueError):
            self.convert()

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

    def add_strips(self, *, gap=0):
        page = self.page()
        page.insert_text((40, 26), "Native header")
        for j in range(3):
            image = Image.new("RGB", (540, 220), "white")
            ImageDraw.Draw(image).text((20, 30), f"Body {j}", fill="black")
            buf = io.BytesIO()
            image.save(buf, format="PNG")
            y = 60 + j * (220 + gap)
            page.insert_image((30, y, 570, y + 220), stream=buf.getvalue())
        page.insert_text((40, 780), "Native footer")
        return page

    def test_scan_strips_are_one_body(self):
        self.add_strips()
        md = self.convert()
        self.ocr.assert_called_once()
        self.assertEqual(md.count("Total 1O0.5%"), 1)
        self.assertLess(md.index("Native header"), md.index("Total"))
        self.assertLess(md.index("Total"), md.index("Native footer"))
        self.assertEqual(self.inventory["pdfMixed"], 1)
        self.assertEqual(self.inventory["images"], 3)
        self.assertEqual(self.events, ["pdfMixed"])
        self.assertEqual(self.report["pdfDetails"][0]["strips"], 3)
        with Image.open(self.root / "export/1/assets/1.png") as raster:
            self.assertAlmostEqual(raster.width / raster.height, 540 / 660, places=2)

    def test_rotated_strip_crop(self):
        self.add_strips().set_rotation(90)
        self.convert(mode="auto")
        self.ocr.assert_called_once()
        with Image.open(self.root / "export/1/assets/1.png") as raster:
            self.assertAlmostEqual(raster.width / raster.height, 660 / 540, places=2)

    def test_separate_illustrations_are_not_joined(self):
        self.add_strips(gap=6)
        self.convert()
        self.ocr.assert_not_called()
        self.assertEqual(len(self.report["images"]), 3)
        self.assertEqual(self.inventory["pdfMixed"], 0)

    def test_native_text_on_strips_stays_native(self):
        self.add_strips().insert_text((60, 240), "Embedded text")
        md = self.convert()
        self.assertIn("Embedded text", md)
        self.ocr.assert_not_called()
        self.assertEqual(self.inventory["pdfMixed"], 0)

    def test_custom_extract_keeps_individual_strips(self):
        self.add_strips()
        self.convert(mode="custom", provider="local", ocr=False, extract=True)
        self.ocr.assert_not_called()
        self.assertEqual(len(self.report["images"]), 3)

    def prose(self, page, top, label):
        for i in range(4):
            for x, col in [(40, "Left"), (320, "Right")]:
                page.insert_text(
                    (x, top + i * 32),
                    f"{label} {col} report paragraph {i}.",
                    fontsize=10,
                )

    def test_columns_and_table_on_same_page(self):
        p = self.page()
        p.insert_text((40, 25), "Header")
        p.draw_line((40, 50), (560, 50))
        self.prose(p, 110, "First")
        grid(p, [HEADER, A, B], 270)
        self.prose(p, 440, "Second")
        md = self.convert()
        self.assertLess(
            md.index("First Left report paragraph 3"),
            md.index("First Right report paragraph 0"),
        )
        self.assertLess(
            md.index("First Right report paragraph 3"), md.index("| Code |")
        )
        self.assertLess(md.index("| 02 | Beta |"), md.index("Second Left"))
        self.assertLess(
            md.index("Second Left report paragraph 3"),
            md.index("Second Right report paragraph 0"),
        )
        self.assertEqual(md.count("report paragraph"), 16)
        self.assertEqual(self.events, ["pdfColumns", "pdfTable"])
        event = self.report["pdfDetails"][1]
        self.assertEqual(md.splitlines()[event["line"] - 1], event["anchor"])

    def test_rule_separates_independent_sections(self):
        p = self.page()
        self.prose(p, 68, "Top")
        p.draw_line((25, 250), (575, 250))
        self.prose(p, 350, "Bottom")
        md = self.convert()
        self.assertLess(
            md.index("Top Right report paragraph 3"), md.index("Bottom Left")
        )
        self.assertLess(
            md.index("Bottom Left report paragraph 3"), md.index("Bottom Right")
        )

    def test_banner_image_does_not_disable_columns(self):
        p = self.page()
        buf = io.BytesIO()
        Image.new("RGB", (510, 52), "grey").save(buf, format="PNG")
        p.insert_image((40, 35, 550, 87), stream=buf.getvalue())
        self.prose(p, 115, "News")
        md = self.convert()
        self.assertLess(md.index("assets/1.png"), md.index("News Left"))
        self.assertLess(
            md.index("News Left report paragraph 3"), md.index("News Right")
        )
        self.ocr.assert_not_called()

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
