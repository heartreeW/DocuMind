"""Regression checks for a PDF with native text and vector graphics only."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pymupdf

from convert import convert


class VisualTests(unittest.TestCase):
    def run_case(self, vision, error="", native=True, include=False):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "input.pdf"
            out = Path(d) / "export/1"
            out.mkdir(parents=True)
            with pymupdf.open() as doc:
                page = doc.new_page()
                page.insert_text((60, 60), "Native text")
                for i in range(3):
                    page.draw_rect((50 + i * 50, 100, 85 + i * 50, 120 + i * 15))
                doc.save(path)
            cfg = {
                "provider": "loopback",
                "name": "input.pdf",
                "native": native,
                "vision": vision,
                "includeAnalysis": include,
                "ocr": False,
                "extract": True,
            }
            with (
                patch("convert.diagnose", return_value=error) as probe,
                patch("convert.recognize", return_value="Mock interpretation") as model,
            ):
                convert(path, out, cfg)
                self.assertEqual(probe.call_count, int(vision))
                self.assertEqual(model.call_count, int(vision and not error))
            md = (out / "document.md").read_text(encoding="utf-8")
            self.assertEqual("Native text" in md, native)
            self.assertEqual(
                "Mock interpretation" in md, include and vision and not error
            )
            self.assertTrue((out / "assets/page-1.jpg").is_file())
            return json.loads((out / "report.json").read_text(encoding="utf-8"))

    def test_vector_modes(self):
        self.assertFalse(self.run_case(False)["analysis"])
        self.assertEqual(
            self.run_case(True)["analysis"][0]["text"], "Mock interpretation"
        )
        self.run_case(True, include=True)
        self.assertEqual(
            self.run_case(True, native=False)["analysis"][0]["status"], "needs_review"
        )
        self.assertTrue(self.run_case(True, "auth_failed")["warnings"])
