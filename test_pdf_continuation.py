"""Page-break regressions built as actual ruled PDF pages."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf as pdf

from convert import convert
from inspection import inspect_file
from pdf_layout import numeric_columns, safe_label
from test_pdf_layout import borderless, grid

REGIONAL = ("Area", "Sales", "Costs")
WEST = ("West", "1,200.50", "811.25")
EAST = ("East", "991.12", "220.15")
DATA = [
    ("West", "1,200.50", "811.25", "723", "250.00"),
    ("East", "991.12", "220.15", "100", "610.13"),
]


def unruled(page, top, *, parents=("Sales 2025", "Sales 2026"), offset=0, rows=None):
    """Center each parent over a pair of unruled, repeated columns."""
    if rows is None:
        rows = [*DATA, ("South", "0", "-111", "224", "0")]
    for i, label in enumerate(parents):
        x = 240 + 220 * i + offset - pdf.get_text_length(label, fontsize=10) / 2
        page.insert_text((x, top), label, fontsize=10)
    for i, row in enumerate([("Area", "Gross", "Net", "Gross", "Net"), *rows], 1):
        for j, value in enumerate(row):
            if value:
                x = 75 + j * 110 - pdf.get_text_length(value, fontsize=10) / 2
                page.insert_text((x, top + i * 23), value, fontsize=10)


def quarterly(page, top, data, *, wrap=False, groups=("Sales 2025", "Sales 2026")):
    """Two horizontal year groups and one stub spanning the two headings."""
    stop = top + 60 + len(data) * 30
    for y in [top, *range(top + 60, stop + 1, 30)]:
        page.draw_line((40, y), (540, y))
    page.draw_line((140, top + 30), (540, top + 30))
    for i in range(6):
        x = 40 + i * 100
        page.draw_line((x, top + (30 if i in (2, 4) else 0)), (x, stop))
    page.insert_text((48, top + 33), "Area", fontsize=10)
    for x, label in zip((148, 348), groups, strict=True):
        page.insert_text(
            (x, top + 12), label.replace(" ", "\n") if wrap else label, fontsize=9
        )
    for j, label in enumerate(("Gross", "Net", "Gross", "Net")):
        page.insert_text((148 + 100 * j, top + 48), label, fontsize=10)
    for i, row in enumerate(data):
        for j, cell in enumerate(row):
            if cell:
                page.insert_text((48 + j * 100, top + 78 + i * 30), cell, fontsize=10)


class ContinuationTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.pdf = self.enterContext(pdf.open())

    def page(self):
        return self.pdf.new_page(width=600, height=800)

    def output(self, *, join=True):
        path = self.root / "test.pdf"
        self.pdf.save(path)
        out = self.root / "export/1"
        out.mkdir(parents=True)
        convert(path, out, {"mode": "faithful", "name": path.name, "joinTables": join})
        self.inventory = inspect_file(path)
        events = json.loads((out / "report.json").read_bytes())["pdfDetails"]
        self.details = events
        self.events = [e["kind"] for e in events]
        md = (out / "document.md").read_text(encoding="utf-8")
        for event in events:
            if "line" in event:
                self.assertEqual(md.splitlines()[event["line"] - 1], event["anchor"])
        return md

    def test_wrapped_parent_heading_repeats_with_single_line_on_next_page(self):
        quarterly(self.page(), 625, DATA[:1], wrap=True)
        quarterly(self.page(), 60, DATA[1:])
        md = self.output()
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        self.assertEqual(md.count("Sales 2025 / Gross"), 1)
        self.assertIn(
            "| West | 1,200.50 | 811.25 | 723 | 250.00 |\n| East | 991.12 | 220.15 | 100 | 610.13 |",
            md,
        )

    def test_merged_header_alone_at_bottom_of_first_page(self):
        quarterly(self.page(), 670, [])
        page = self.page()
        for i in range(3):
            page.draw_line((40, 50 + i * 30), (540, 50 + i * 30))
        for i in range(6):
            page.draw_line((40 + 100 * i, 50), (40 + 100 * i, 110))
        for i, row in enumerate(DATA):
            for j, value in enumerate(row):
                page.insert_text((48 + j * 100, 68 + i * 30), value, fontsize=10)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertIn(
            "| Area | Sales 2025 / Gross | Sales 2025 / Net | Sales 2026 / Gross | Sales 2026 / Net |",
            md,
        )
        self.assertIn(
            "|---|---|---|---|---|\n| West | 1,200.50 | 811.25 | 723 | 250.00 |", md
        )

    def test_empty_continuation_cell_does_not_hide_the_first_record(self):
        grid(self.page(), [REGIONAL, WEST], 685)
        grid(self.page(), [("North", "", "120.35"), EAST], 55)
        md = self.output()
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        self.assertIn(
            "| West | 1,200.50 | 811.25 |\n| North |  | 120.35 |\n| East | 991.12 | 220.15 |",
            md,
        )

    def test_interior_blank_amount_and_accounting_loss(self):
        grid(self.page(), [REGIONAL, WEST], 685)
        grid(
            self.page(),
            [EAST, ("North", "(1,022.29)", ""), ("South", "32.12", "0.00")],
            55,
        )
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertIn("| North | (1,022.29) |  |\n| South | 32.12 | 0.00 |", md)

    def test_headerless_change_from_currency_to_percent_is_not_continuation(self):
        grid(self.page(), [REGIONAL, ("West", "$1,200", "$500")], 685)
        grid(self.page(), [("North", "8.6%", "11%"), ("East", "5.0%", "2%")], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertNotIn("pdfJoined", self.events)
        self.assertIn("8.6%", md)

    def test_duplicate_record_with_codes_and_amount_is_not_a_header(self):
        record = ("SKU 12", "April", "USD 800.99")
        grid(self.page(), [record, ("SKU 13", "May", "USD 101.53")], 685)
        grid(self.page(), [record, ("SKU 14", "June", "USD 230.00")], 55)
        md = self.output()
        self.assertEqual(md.count("USD 800.99"), 2)
        self.assertNotIn("pdfJoined", self.events)

    def test_grouped_parent_amount_is_not_replicated_as_a_heading(self):
        quarterly(self.page(), 110, DATA, groups=("100.50", "200.35"))
        md = self.output()
        self.assertEqual(md.count("100.50"), 1)
        self.assertEqual(md.count("200.35"), 1)

    def test_different_year_in_wrapped_heading_breaks_continuation(self):
        quarterly(self.page(), 625, DATA[:1], wrap=True)
        quarterly(self.page(), 60, DATA[1:], groups=("Sales 2025", "Sales 2027"))
        md = self.output()
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertIn("Sales 2026 / Gross", md)
        self.assertIn("Sales 2027 / Gross", md)

    def test_unconfirmed_merged_header_preserves_native_text(self):
        quarterly(self.page(), 670, [], wrap=True)
        self.page().insert_text((50, 40), "Next section")
        md = self.output()
        self.assertNotIn("pdfTable", self.events)
        self.assertEqual(md.count("2025"), 1)
        self.assertEqual(md.count("2026"), 1)
        self.assertIn("Next section", md)

    def test_blank_first_record_stays_below_separator_on_an_isolated_page(self):
        grid(self.page(), [("North", "", "120.35"), EAST], 55)
        md = self.output()
        self.assertEqual(self.events, ["pdfTable"])
        self.assertEqual(self.details[0]["rows"], 2)
        self.assertIn("|---|---|---|\n| North |  | 120.35 |", md)

    def test_blank_first_record_is_data_when_joining_disabled(self):
        grid(self.page(), [REGIONAL, WEST], 685)
        grid(self.page(), [("North", "", "120.35"), EAST], 55)
        md = self.output(join=False)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertEqual(self.details[1]["rows"], 2)
        self.assertIn("|---|---|---|\n| North |  | 120.35 |", md)

    def test_sparse_rows_need_common_numeric_column(self):
        grid(self.page(), [REGIONAL, WEST], 685)
        grid(self.page(), [("North", "", "120.35"), ("East", "291.10", "")], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertIn("| North |  | 120.35 |\n| East | 291.10 |  |", md)

    def test_same_header_different_currency_is_not_continuation(self):
        grid(self.page(), [REGIONAL, ("West", "$500", "100")], 685)
        grid(self.page(), [REGIONAL, ("North", "8.6%", "70")], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertEqual(md.count("| Area | Sales | Costs |"), 2)

    def test_duplicate_product_identifiers_are_kept(self):
        record = ("SKU 12", "Stock", "Available")
        grid(self.page(), [record, ("SKU 13", "Stock", "Reserved")], 685)
        grid(self.page(), [record, ("SKU 14", "Stock", "Reserved")], 55)
        md = self.output()
        self.assertEqual(md.count("SKU 12"), 2)
        self.assertNotIn("pdfJoined", self.events)

    def test_blank_year_stub_does_not_merge_into_data(self):
        grid(self.page(), [REGIONAL, WEST], 685)
        grid(self.page(), [("", "2025", "2026"), EAST], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertIn("|  | 2025 | 2026 |\n|---|---|---|", md)

    def test_wrapped_chinese_groups_do_not_gain_a_space(self):
        for i, top in enumerate((625, 60)):
            p = self.page()
            quarterly(p, top, [DATA[i]], groups=("", ""))
            for x, label in ((148, "去年\n销售收入"), (348, "今年\n销售收入")):
                p.insert_text(
                    (x, top + 12),
                    label if not i else label.replace("\n", ""),
                    fontname="china-s",
                    fontsize=9,
                )
        md = self.output()
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        self.assertEqual(md.count("去年销售收入 / Gross"), 1)
        self.assertEqual(md.count("今年销售收入 / Net"), 1)

    def test_blank_last_amount_cannot_hide_currency_change(self):
        grid(self.page(), [REGIONAL, ("West", "$300", "18"), ("Sale", "", "23")], 650)
        grid(self.page(), [("East", "11%", "28"), ("South", "12%", "35")], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertNotIn("pdfJoined", self.events)
        self.assertEqual(md.count("$300"), 1)
        self.assertEqual(md.count("11%"), 1)

    def test_unit_change_after_blank_middle_page_starts_new_table(self):
        grid(self.page(), [REGIONAL, ("West", "-$50", "18")], 685)
        blank = [(f"Zone {i}", "", "25") for i in range(21)]
        grid(self.page(), [REGIONAL, *blank], 40)
        grid(self.page(), [REGIONAL, ("North", "+15%", "11")], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertEqual(self.inventory["tables"], 2)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined", "pdfTable"])
        self.assertEqual(md.count("| Area | Sales | Costs |"), 2)
        self.assertEqual(md.count("|  | 25 |"), 21)
        self.assertIn("| North | +15% | 11 |", md)

    def test_unit_history_applies_even_when_labels_are_not_repeated(self):
        grid(self.page(), [REGIONAL, ("West", "USD -123", "18")], 685)
        grid(self.page(), [(f"Zone {i}", "", "25") for i in range(21)], 40)
        grid(self.page(), [("East", "12.0%", "31"), ("South", "16%", "45")], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined", "pdfTable"])
        self.assertIn("|---|---|---|\n| East | 12.0% | 31 |", md)
        self.assertEqual(self.details[-1]["rows"], 2)

    def test_same_currency_survives_a_page_of_empty_values(self):
        grid(self.page(), [REGIONAL, ("West", "USD -123", "18")], 685)
        grid(self.page(), [(f"Zone {i}", "", "25") for i in range(21)], 40)
        grid(self.page(), [REGIONAL, ("East", "328 usd", "31")], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 2)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined", "pdfJoined"])
        self.assertIn("| Zone 20 |  | 25 |\n| East | 328 usd | 31 |", md)

    def test_iso_currency_change_splits_tables_without_losing_values(self):
        grid(self.page(), [REGIONAL, ("West", "USD 250", "23")], 685)
        grid(self.page(), [REGIONAL, ("East", "130 EUR", "31")], 55)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertEqual(md.count("| Area | Sales | Costs |"), 2)
        self.assertEqual(md.count("USD 250"), 1)
        self.assertEqual(md.count("130 EUR"), 1)

    def test_currency_in_merged_cell_is_not_copied_into_both_headings(self):
        quarterly(self.page(), 110, DATA, groups=("USD 100", "200 EUR"))
        md = self.output()
        self.assertEqual(md.count("USD 100"), 1)
        self.assertEqual(md.count("200 EUR"), 1)
        self.assertIn("1,200.50", md)
        self.assertNotIn("pdfTable", self.events)

    def test_integer_amount_with_currency_is_not_a_continuation_header(self):
        grid(
            self.page(),
            [("East", "April", "USD 840"), ("South", "May", "USD 902")],
            685,
        )
        grid(
            self.page(), [("West", "June", "USD 431"), ("North", "July", "USD 230")], 55
        )
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertIn("|---|---|---|\n| East | April | USD 840 |", md)
        self.assertIn("|---|---|---|\n| West | June | USD 431 |", md)

    def test_signed_amounts_can_continue_without_labels(self):
        grid(self.page(), [REGIONAL, ("West", "-$50", "12.0%")], 685)
        grid(self.page(), [("East", "$-123", "+15%"), ("South", "($250)", "0%")], 55)
        md = self.output()
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        self.assertIn("| West | -$50 | 12.0% |\n| East | $-123 | +15% |", md)
        self.assertIn("| South | ($250) | 0% |", md)

    def test_units_do_not_turn_titles_and_codes_into_amounts(self):
        amounts = (
            "-$50",
            "USD -123",
            "(€250)",
            "12.0%",
            "+15%",
            "250 EUR",
            "￥90",
            "9万元",
            "100 元",
            "480円",
            "人民幣300",
            "15％",
        )
        labels = ("Sales 2025 ($)", "单元 2026", "USDollar1", "ACUSD123", "FY2026")
        self.assertEqual(numeric_columns(amounts + labels), set(range(len(amounts))))
        for value in amounts:
            self.assertFalse(safe_label(value), value)
        for value in labels:
            self.assertTrue(safe_label(value), value)

    def test_borderless_sparse_amounts_keep_column_positions_and_page_anchors(self):
        borderless(self.page(), [REGIONAL, WEST, ("South", "", "(255)"), EAST], 650)
        borderless(self.page(), [REGIONAL, EAST, ("North", "0", ""), WEST], 60)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        self.assertEqual(md.count("| Area | Sales | Costs |"), 1)
        self.assertEqual(md.count("| West | 1,200.50 | 811.25 |"), 2)
        self.assertEqual(md.count("| East | 991.12 | 220.15 |"), 2)
        self.assertIn("| South |  | (255) |", md)
        self.assertIn("| North | 0 |  |", md)

    def test_borderless_unaligned_or_adjacent_blanks_preserve_native_text(self):
        p = self.page()
        borderless(p, [REGIONAL, WEST, ("South", "", ""), EAST], 80)
        # The amount is between columns. Do not place it in either field.
        p.insert_text((318, 128), "180", fontsize=10)
        borderless(
            self.page(),
            [REGIONAL, WEST, ("North", "", "254"), ("East", "125", ""), EAST],
            80,
        )
        md = self.output()
        self.assertEqual(self.inventory["tables"], 0)
        self.assertNotIn("pdfTable", self.events)
        for value in ("180", "254", "125"):
            self.assertEqual(md.count(value), 1)

    def test_borderless_consecutive_blanks_with_a_shared_anchor(self):
        rows = [
            REGIONAL,
            WEST,
            ("A", "", "0"),
            ("B", "", "(224)"),
            ("C", "", "1,256"),
            EAST,
        ]
        borderless(self.page(), rows, 600)
        borderless(self.page(), rows, 60)
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        self.assertEqual(md.count("| Area | Sales | Costs |"), 1)
        self.assertEqual(
            md.count("| A |  | 0 |\n| B |  | (224) |\n| C |  | 1,256 |"), 2
        )

    def test_borderless_missing_values_do_not_hide_unit_changes(self):
        for value, top in (("USD 35", 600), ("35%", 60)):
            borderless(
                self.page(),
                [
                    REGIONAL,
                    ("West", value, "22"),
                    ("A", "", "0"),
                    ("B", "", "255"),
                    EAST,
                ],
                top,
            )
        md = self.output()
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertEqual(md.count("| Area | Sales | Costs |"), 2)
        for value in ("USD 35", "35%"):
            self.assertEqual(md.count(value), 1)

    def test_borderless_requires_common_metric_across_entire_sparse_run(self):
        # Each adjacent pair shares a metric, but no metric spans the run.
        unruled(
            self.page(),
            90,
            rows=[
                DATA[0],
                ("A", "", "10", "23", ""),
                ("B", "88", "", "93", ""),
                ("C", "20", "", "", "112"),
                DATA[1],
            ],
        )
        md = self.output()
        self.assertEqual(self.inventory["tables"], 0)
        self.assertIn("112", md)
        self.assertNotIn("| Area |", md)

    def test_borderless_cannot_infer_amounts_from_a_lone_row_id(self):
        borderless(
            self.page(),
            [
                ("Code", "Q1", "Q2"),
                ("01", "45", "0"),
                ("02", "", ""),
                ("03", "15", "40"),
            ],
            80,
        )
        md = self.output()
        self.assertEqual(self.inventory["tables"], 0)
        self.assertIn("02", md)

    def test_borderless_grouped_heading_with_multiple_numeric_gaps(self):
        unruled(
            self.page(),
            100,
            rows=[
                DATA[0],
                ("North", "", "421", "", "0"),
                ("South", "135", "", "", "(120)"),
                DATA[1],
            ],
        )
        md = self.output()
        self.assertEqual(self.events, ["pdfTable"])
        self.assertEqual(self.inventory["tables"], 1)
        self.assertIn(
            "| Area | Sales 2025 / Gross | Sales 2025 / Net | Sales 2026 / Gross | Sales 2026 / Net |",
            md,
        )
        self.assertIn("| North |  | 421 |  | 0 |\n| South | 135 |  |  | (120) |", md)
        self.assertEqual(self.details[0]["rows"], 4)
        self.assertLess(self.details[0]["region"][1], 100 / 800)

    def test_borderless_grouped_headers_and_page_anchors(self):
        unruled(self.page(), 610)
        unruled(self.page(), 60)
        md = self.output()
        self.assertEqual(self.events, ["pdfTable", "pdfJoined"])
        self.assertEqual(self.inventory["possibleJoins"], 1)
        self.assertEqual(md.count("Sales 2025 / Gross"), 1)
        self.assertEqual(md.count("| South | 0 | -111 | 224 | 0 |"), 2)

    def test_borderless_different_parent_splits_the_table(self):
        unruled(self.page(), 610)
        unruled(self.page(), 60, parents=("Costs 2025", "Costs 2026"))
        md = self.output()
        self.assertEqual(self.events, ["pdfTable", "pdfTable"])
        self.assertEqual(self.inventory["possibleJoins"], 0)
        self.assertEqual(md.count("Sales 2025 / Gross"), 1)
        self.assertEqual(md.count("Costs 2025 / Gross"), 1)

    def test_borderless_ambiguous_group_headings_preserve_native_text(self):
        unruled(self.page(), 60, parents=("USD 114", "189 EUR"))
        unruled(self.page(), 60, parents=("Total: 115", "Total: 189"))
        unruled(self.page(), 60, offset=15)
        unruled(self.page(), 60, parents=("East", "East"))
        unruled(self.page(), 60, parents=("Parent",))
        unruled(
            self.page(), 60, rows=[DATA[0], ("East", "Item", "0", "12", "5"), DATA[1]]
        )
        md = self.output()
        self.assertEqual(self.events, [])
        self.assertEqual(self.inventory["tables"], 0)
        for text in ("USD 114", "189 EUR", "Total: 115", "Parent", "Item"):
            self.assertEqual(md.count(text), 1)
