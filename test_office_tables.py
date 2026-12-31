"""Actual Office packages exercise extraction, escaping and the final Markdown."""

import json
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.sax.saxutils import escape

from openpyxl import Workbook
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula

from convert import convert, excel_value
from sample_files import word_file


def cell(text, width=1, merge="", *, bold=False, italic=False):
    flags = ("<w:b/>" if bold else "") + ("<w:i/>" if italic else "")
    style = f"<w:rPr>{flags}</w:rPr>" if flags else ""
    span = f'<w:gridSpan w:val="{width}"/>' if width > 1 else ""
    if merge == "restart":
        span += '<w:vMerge w:val="restart"/>'
    if merge == "continue":
        span += "<w:vMerge/>"
    body = escape(text)
    for char, tag in [("\n", "br"), ("\r", "cr"), ("\t", "tab")]:
        body = body.replace(char, f"</w:t><w:{tag}/><w:t>")
    return f"<w:tc><w:tcPr>{span}</w:tcPr><w:p><w:r>{style}<w:t>{body}</w:t></w:r></w:p></w:tc>"


def word_table(path, *, bold=False, copies=1, group=None, details=None):
    word_file(path, "Before")
    with zipfile.ZipFile(path) as f:
        files = {key: f.read(key) for key in f.namelist()}
    rows = [
        [
            cell("Region", merge="restart", bold=bold),
            cell("Revenue", 2, bold=bold),
            cell("Costs", 2, bold=bold),
        ],
        [cell("", merge="continue"), cell("Q1"), cell("Q2"), cell("Q1"), cell("Q2")],
        [
            cell("East_region", merge="restart"),
            cell("012"),
            cell("4"),
            cell("5"),
            cell("6"),
        ],
        [cell("", merge="continue"), cell("A|B"), cell("7"), cell("8"), cell("9")],
        [cell("Total", 2), cell("4"), cell("8"), cell("207")],
    ]
    if group:
        rows[0][1] = group
    if details:
        rows[3][1:] = details
    table = (
        "<w:tbl><w:tblGrid>"
        + '<w:gridCol w:w="1200"/>' * 5
        + "</w:tblGrid>"
        + "".join("<w:tr>" + "".join(r) + "</w:tr>" for r in rows)
        + "</w:tbl>"
    )
    table = table * copies + "<w:p><w:r><w:t>After</w:t></w:r></w:p>"
    files["word/document.xml"] = files["word/document.xml"].replace(
        b"</w:body>", table.encode() + b"</w:body>"
    )
    with zipfile.ZipFile(path, "w") as out:
        for name, data in files.items():
            out.writestr(name, data)


class OfficeTables(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def convert(self, path, structure=True):
        folder = self.root / "export" / "1"
        folder.mkdir(parents=True)
        convert(
            path,
            folder,
            {"mode": "faithful", "name": path.name, "structure": structure},
        )
        self.info = json.loads((folder / "report.json").read_text(encoding="utf-8"))
        self.source = (self.root / "preview/1/text.txt").read_text(encoding="utf-8")
        return (folder / "document.md").read_text(encoding="utf-8")

    def complex_sheet(self):
        book = Workbook()
        ws = book.active
        ws.title = "Income"
        ws.append(["Regional totals"])
        ws.append(["Region", "Revenue", None, None, None])
        ws.append([None, 2025, None, 2026, None])
        ws.append([None, "Gross", "Net", "Visits", "Rate"])
        ws.append(["East", 1256.555, -213.565, 2000, "=B5/D5"])
        ws.append([None, 0, None, 34, 0.0865])
        for merged in ["A1:E1", "A2:A4", "B2:E2", "B3:C3", "D3:E3", "A5:A6"]:
            ws.merge_cells(merged)
        ws["B5"].number_format = '"$"#,##0.00'
        ws["C5"].number_format = '"$"#,##0.00_);[Red]("$"#,##0.00)'
        ws["D5"].number_format = "000000"
        ws["E5"].number_format = "0.0%"
        ws["E6"].number_format = "0.0%;[Red](0.0%)"
        path = self.root / "report.xlsx"
        book.save(path)
        return path

    def test_excel_nested_header_and_formula(self):
        text = self.convert(self.complex_sheet())
        self.assertIn(
            "### Regional totals\n\n| Region | Revenue / 2025 / Gross | Revenue / 2025 / Net | Revenue / 2026 / Visits | Revenue / 2026 / Rate |",
            text,
        )
        self.assertIn(
            "| East | $1,256.56 | ($213.57) | 002000 | 62.8% |\n|  | 0 |  | 34 | 8.7% |",
            text,
        )
        self.assertEqual(self.info["formulas"][0]["cell"], "Income!E5")
        self.assertIn("=B5/D5", self.source)
        self.assertEqual(text.count("East"), 1)

    def test_excel_unstructured_keeps_original_positions(self):
        text = self.convert(self.complex_sheet(), structure=False)
        self.assertIn("Region\tRevenue\t\t\t\n\t2025\t\t2026\t", text)
        self.assertNotIn("Revenue /", text)

    def test_horizontal_totals_are_not_copied(self):
        book = Workbook()
        ws = book.active
        ws.append(["Code", "Region", "Gross", "Net"])
        ws.append(["003", "East", 10, 5])
        ws.append(["Subtotal", None, 10, 5])
        ws.merge_cells("A3:B3")
        path = self.root / "test.xlsx"
        book.save(path)
        text = self.convert(path)
        self.assertIn("| Code | Region | Gross | Net |", text)
        self.assertIn("| Subtotal |  | 10 | 5 |", text)

    def test_grouped_financial_values_remain_once_in_excel(self):
        book = Workbook()
        labels = ["USD 1,020.50", "80元", "-8.7% YoY", "(215万元)", "EUR 420"]
        for i, label in enumerate(labels):
            ws = book.create_sheet() if i else book.active
            ws.append(["客户", label, None, "成本", None])
            ws.append([None, "含税", "未税", "含税", "未税"])
            ws.append(["华东", -123.456, None, -0.0865, 0])
            ws["B3"].number_format = "#,##0.00;[Red](#,##0.00)"
            ws["D3"].number_format = "0.0%;[Red](0.0%)"
            for rect in ("A1:A2", "B1:C1", "D1:E1"):
                ws.merge_cells(rect)
        path = self.root / "financial.xlsx"
        book.save(path)
        md = self.convert(path)
        for label in labels:
            with self.subTest(label=label):
                self.assertEqual(md.count(label), 1)
                self.assertIn(f"| 客户 | {label} |  | 成本 |  |", md)
        self.assertEqual(md.count("|  | 含税 | 未税 | 含税 | 未税 |"), len(labels))
        self.assertEqual(md.count("| 华东 | (123.46) |  | (8.7%) | 0 |"), len(labels))

    def test_incomplete_nested_header_preserves_every_row(self):
        book = Workbook()
        ws = book.active
        ws.append(["Region", "Group", None])
        ws.append([None, "Amount", None])
        ws.append(["Area", "Code", "Note"])
        ws.append(["East", "001", "=SUM(1,2)"])
        ws.merge_cells("A1:A2")
        ws.merge_cells("B1:C1")
        path = self.root / "test.xlsx"
        book.save(path)
        text = self.convert(path)
        self.assertIn("| Region | Group |  |\n|---|---|---|", text)
        self.assertIn("|  | Amount |  |\n| Area | Code | Note |", text)
        self.assertIn("| East | 001 | =SUM(1,2) |", text)
        self.assertEqual(self.info["formulas"][0]["status"], "needs_review")

    def test_masks(self):
        for number, fmt, expected in (
            (-0.0865, "0.0%;[Red](0.0%)", "(8.7%)"),
            (-0.0865, "0.0%;[Red]0.0%", "-8.7%"),
            (12000.565, "¥#,##0.00", "¥12,000.57"),
            (-1020.5, "#,##0.00_);(#,##0.00)", "(1,020.50)"),
            (12.55, "[>0]0.0;0.00", "12.55"),
            (0, '0.00;[Red](0.00);"-"', "0"),
        ):
            self.assertEqual(excel_value(number, fmt), expected)

    def test_array_formula_without_cache_uses_source_text(self):
        book = Workbook()
        ws = book.active
        ws.append(["Name", "Amount"])
        ws.append(["One", 20])
        ws.append(["Two", 15])
        ws["B4"] = ArrayFormula("B4", "=SUM(B2:B3)")
        ws["B5"] = DataTableFormula("B5:B6", r1="A2")
        path = self.root / "test.xlsx"
        book.save(path)
        text = self.convert(path)
        self.assertIn("=SUM(B2:B3)", text)
        self.assertIn("ref=B5:B6", text)
        self.assertEqual(self.info["formulas"][0]["formula"], "=SUM(B2:B3)")
        self.assertNotIn("object at 0x", text + self.source + str(self.info))

    def test_word_merges_and_literal_pipe(self):
        path = self.root / "report.docx"
        word_table(path)
        text = self.convert(path)
        self.assertIn(
            "| Region | Revenue / Q1 | Revenue / Q2 | Costs / Q1 | Costs / Q2 |", text
        )
        self.assertIn(r"|  | A\|B | 7 | 8 | 9 |", text)
        self.assertIn("| Total |  | 4 | 8 | 207 |", text)
        self.assertEqual(text.count("East"), 1)
        self.assertIn(r"| East\_region | 012 | 4 | 5 | 6 |", text)
        self.assertTrue(text.startswith("Before\n\n|"))
        self.assertTrue(text.endswith("\n\nAfter"))

    def test_word_bold_and_merged_heading(self):
        path = self.root / "report.docx"
        word_table(path, bold=True)
        text = self.convert(path)
        self.assertIn("| **Region** | **Revenue** / Q1 | **Revenue** / Q2 |", text)
        self.assertIn(r"|  | A\|B | 7 | 8 | 9 |", text)

    def test_word_wrapped_heading_keeps_numbers_in_their_columns(self):
        path = self.root / "wrapped.docx"
        word_table(
            path,
            group=cell("Gross\nRevenue", 2, bold=True),
            details=[cell("-8.7%"), cell(""), cell("(300.05)"), cell("9")],
        )
        md = self.convert(path)
        self.assertIn(
            "| Region | **Gross Revenue** / Q1 | **Gross Revenue** / Q2 |", md
        )
        self.assertIn("|  | -8.7% |  | (300.05) | 9 |", md)
        self.assertEqual(md.count("-8.7%"), 1)

    def test_word_italic_and_literal_pipe_do_not_shift_the_row(self):
        path = self.root / "italic.docx"
        word_table(
            path,
            group=cell("2025", 2, bold=True),
            details=[cell("-8.7%", italic=True), cell(""), cell("A|B"), cell("9")],
        )
        md = self.convert(path)
        self.assertIn("| Region | **2025** / Q1 | **2025** / Q2 |", md)
        self.assertIn(r"|  | *-8.7%* |  | A\|B | 9 |", md)

    def test_word_breaks_do_not_concatenate_amounts(self):
        path = self.root / "breaks.docx"
        word_table(
            path,
            group=cell("Product V2.3", 2),
            details=[cell("001\r23"), cell("100\t200"), cell(""), cell("0")],
        )
        md = self.convert(path)
        self.assertIn("| Region | Product V2.3 / Q1 | Product V2.3 / Q2 |", md)
        self.assertIn("|  | 001 23 | 100 200 |  | 0 |", md)

    def test_word_paragraphs_keep_year_and_unit_only_heading(self):
        path = self.root / "paragraphs.docx"
        group = cell("FY2025", 2).replace(
            "</w:tc>", "<w:p><w:r><w:t>收入（万元）</w:t></w:r></w:p></w:tc>"
        )
        word_table(path, group=group)
        md = self.convert(path)
        self.assertIn("| FY2025 收入（万元） / Q1 | FY2025 收入（万元） / Q2 |", md)
        self.assertIn(r"|  | A\|B | 7 | 8 | 9 |", md)

    def test_word_amount_with_currency_is_not_expanded_across_columns(self):
        path = self.root / "amount.docx"
        word_table(path, group=cell("USD 1,020.50", 2, bold=True))
        md = self.convert(path)
        self.assertEqual(md.count("USD 1,020.50"), 1)
        self.assertIn("| Region | **USD 1,020.50** |  | Costs |  |", md)
        self.assertIn("|  | Q1 | Q2 | Q1 | Q2 |", md)
        self.assertIn(r"|  | A\|B | 7 | 8 | 9 |", md)

    def test_adjacent_identical_word_tables_stay_separate(self):
        path = self.root / "report.docx"
        word_table(path, copies=2)
        text = self.convert(path)
        self.assertEqual(text.count("Revenue / Q2"), 2)
        self.assertEqual(text.count("| Total |  | 4 | 8 | 207 |"), 2)

    def test_plain_word_keeps_native_values_once(self):
        path = self.root / "report.docx"
        word_table(path)
        text = self.convert(path, structure=False)
        self.assertEqual(text.count("Revenue"), 1)
        self.assertIn("East_region", text)
        self.assertIn("A|B", text)
