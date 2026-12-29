"""Conversion fidelity checks, independent of platform OCR accuracy."""

import json
import unittest
from datetime import date, datetime, time
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from openpyxl import Workbook
from PIL import Image

from convert import convert, excel_value
from fidelity import OcrMarks, review_fragments
from provider import diagnose


class Corrections(unittest.TestCase):
    def test_mixed_code_review_is_opt_in(self):
        text = "✈️ Ro0m302, ro0m and DataCenterl01. Ro0m302"
        checks = review_fragments(text)
        marks = OcrMarks()
        self.assertEqual(marks.resolve(marks.mark(text, checks)), text)
        self.assertEqual(
            [c["text"] for c in checks], ["Ro0m302", "ro0m", "DataCenterl01"]
        )
        self.assertEqual(len(checks[0]["offsets"]), 2)
        for check in checks:
            self.assertEqual(check["reason"], "ambiguousCode")
            self.assertNotIn("suggestion", check)
        self.assertFalse(review_fragments("Room302 DataCenter101 0101 File2026 A-123"))

    def test_ocr_occurrences_ignore_native_and_surrogates(self):
        text = (
            "🎯 Al and Al\n图文分析报告\nL\nL item\nRate -1O0.5% and 3.O%\nMarkltDown"
        )
        checks = review_fragments(text)
        marks = OcrMarks()
        start = "Al in native text · 🔍\n"
        final = marks.resolve(start + marks.mark(text, checks))
        self.assertEqual(final, start + text)
        positions = {c["text"]: c["offsets"] for c in checks}
        self.assertEqual(len(positions["Al"]), 2)
        self.assertEqual(len(positions["L"]), 1)
        self.assertGreater(positions["Al"][0], len(start))
        for word, indexes in positions.items():
            for i in indexes:
                encoded = word.encode("utf-16-le")
                self.assertEqual(
                    final.encode("utf-16-le")[2 * i : 2 * i + len(encoded)], encoded
                )
        self.assertEqual(
            [c.get("suggestion") for c in checks],
            ["AI", None, "-100.5%", "3.0%", "MarkItDown"],
        )
        self.assertEqual(review_fragments("MarkItDown AI HelloWorld"), [])

    def test_ocr_failure_and_empty_reading_differ(self):
        for failed in (False, True):
            with self.subTest(failed=failed), TemporaryDirectory() as tmp:
                path = Path(tmp) / "file.jpg"
                Image.new("RGB", (200, 120), "white").save(path)
                out = Path(tmp) / "export/1"
                out.mkdir(parents=True)
                with patch(
                    "convert.recognize",
                    side_effect=RuntimeError("internal error") if failed else None,
                    return_value="",
                ):
                    convert(path, out, {"name": path.name, "mode": "auto", "lang": 0})
                info = json.loads((out / "report.json").read_text(encoding="utf8"))
                item = info["images"][0]
                self.assertEqual(item["status"], "failed" if failed else "unreadable")
                self.assertIn(
                    "运行失败" if failed else "未识别出文字", info["warnings"][0]
                )
                self.assertNotIn("internal error", str(info))
                self.assertEqual((out / item["path"]).read_bytes(), path.read_bytes())

    def test_local_probe(self):
        with patch("provider.probe", side_effect=RuntimeError()):
            self.assertEqual(
                diagnose({"provider": "local"}, Path("unused")), "localOcrFailed"
            )

    def test_excel_formats(self):
        for value, mask, expected in [
            (37, "000000", "000037"),
            (-37, "0000", "-0037"),
            (0.0865, "0.0%", "8.7%"),
            (-0.0865, "0.0%", "-8.7%"),
            (1234567.895, "#,##0.00", "1,234,567.90"),
            (0, "0.00", "0.00"),
            ("007", "0%", "007"),
            (False, "0%", "False"),
            (None, "0%", ""),
            (3.125, "General", "3.125"),
            (12.34, "0.00;[Red](0.00)", "12.34"),
            (date(2026, 1, 2), "yyyy-mm-dd", "2026-01-02"),
            (datetime(2026, 1, 2), "dd/mm/yyyy", "02/01/2026"),
            (datetime(2026, 1, 2), "mm.dd.yyyy", "01.02.2026"),
            (time(9, 5, 4), "hh:mm:ss", "09:05:04"),
        ]:
            with self.subTest(mask=mask, value=value):
                self.assertEqual(excel_value(value, mask), expected)

    def test_excel_formula_and_plain_text(self):
        for structured in (True, False):
            with self.subTest(structured=structured), TemporaryDirectory() as tmp:
                path = Path(tmp) / "test.xlsx"
                out = Path(tmp) / "export/1"
                out.mkdir(parents=True)
                book = Workbook()
                sheet = book.active
                sheet.append(["Saves", "Visits", "Rate", "Note"])
                sheet.append([173, 2000, "=A2/B2", "a\\|b\r\nhi"])
                sheet["C2"].number_format = "0.0%"
                book.save(path)
                convert(
                    path,
                    out,
                    {"mode": "auto", "name": path.name, "structure": structured},
                )
                body = (out / "document.md").read_text(encoding="utf8")
                self.assertIn(
                    r"| 173 | 2000 | 8.7% | a\\\|b hi |"
                    if structured
                    else "173\t2000\t8.7%\ta\\|b hi",
                    body,
                )
                info = json.loads((out / "report.json").read_text(encoding="utf8"))
                self.assertEqual(info["formulas"][0]["status"], "recovered")
                self.assertAlmostEqual(info["formulas"][0]["calculated"], 0.0865)
