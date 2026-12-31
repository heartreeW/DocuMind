"""Synthetic OCR evidence. No credentials or installed native engines needed."""

import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf as pdf
from PIL import Image, ImageDraw

from convert import convert
from fidelity import OcrMarks, review_fragments
from provider import code_evidence, identifier_line, recognize

LOCAL = {"provider": "local"}


def render(label, font="helv"):
    with pdf.open() as doc:
        page = doc.new_page(width=650, height=150)
        page.insert_text((30, 90), label, fontname=font, fontsize=34)
        image = Image.open(
            io.BytesIO(page.get_pixmap(matrix=pdf.Matrix(2, 2)).tobytes("png"))
        )
    left, top, right, bottom = (
        image.convert("L").point([255] * 165 + [0] * 91).getbbox()
    )
    return image, [
        (left - 3, top - 3),
        (right + 3, top - 3),
        (right + 3, bottom + 3),
        (left - 3, bottom + 3),
    ]


class IdentifierTests(unittest.TestCase):
    def test_spacing_requires_original_pixels(self):
        joined, _ = render("MachineCode101", "tiro")
        spaced, _ = render("MachineCode 101", "tiro")
        reading = "MachineCode 101"
        for alternate in ("MachineCode101", reading):
            self.assertEqual(
                identifier_line(joined, reading, alternate), "MachineCode101"
            )
            self.assertEqual(identifier_line(spaced, reading, alternate), reading)
        for alternate in (
            "MachineCode10",
            "MachineCode107",
            "MachineCodel01",
            "MachineMode101",
        ):
            self.assertEqual(identifier_line(joined, reading, alternate), reading)
        ImageDraw.Draw(joined).line((0, 10, 400, 10), fill="black")
        self.assertEqual(identifier_line(joined, reading, "MachineCode101"), reading)

    def test_missing_character_requires_an_extra_glyph(self):
        source, _ = render("PackageID246")
        reading = "Package D246"
        self.assertEqual(
            identifier_line(source, reading, "PackageID246"), "PackageID246"
        )
        short, _ = render("PackageD246")
        self.assertEqual(identifier_line(short, reading, "PackageID246"), reading)
        for text in ("合同编号 101", "Amount 152", "2 018", "1,000 元", "New York 243"):
            self.assertEqual(identifier_line(source, text, text), text)

    def test_layout_uses_same_result_and_excludes_raw_read(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "label.png"
            render("MachineCode101", "tiro")[0].save(path)
            row = {
                "x": 0.2,
                "y": 0.5,
                "text": "MachineCode 101",
                "verbatim": "MachineCode101",
            }
            layout = []
            with (
                patch("provider.sys.platform", "darwin"),
                patch(
                    "provider.subprocess.check_output",
                    return_value=json.dumps([row]).encode(),
                ),
            ):
                text = recognize(LOCAL, path, layout=layout)
            self.assertEqual(text, "MachineCode101")
            self.assertEqual(layout, [{"x": 0.2, "y": 0.5, "text": text}])

    def test_windows_lookalikes_remain_unedited(self):
        for correct, typo in (
            ("Book411", "Bo0k411"),
            ("Cart101", "Cartl01"),
            ("Read book 302", "Read bo0k 302"),
        ):
            with self.subTest(label=correct), TemporaryDirectory() as tmp:
                image, quad = render(correct)
                path = Path(tmp) / "label.png"
                image.save(path)
                layout = []
                with (
                    patch("provider.sys.platform", "win32"),
                    patch("provider.windows_ocr") as factory,
                ):
                    factory.return_value.return_value = ([(quad, typo, 0.99)], None)
                    result = recognize(LOCAL, path, layout=layout)
                    self.assertEqual(factory.return_value.call_count, 1)
                self.assertEqual(result, typo)
                checks = review_fragments(result, json.loads(json.dumps(layout)))
                marks = OcrMarks()
                self.assertEqual(marks.resolve(marks.mark(result, checks)), typo)
                finding = checks[0]
                self.assertEqual(finding["evidence"], "matchingGlyph")
                self.assertEqual(
                    typo.replace(finding["text"], finding["suggestion"]), correct
                )
                self.assertNotIn("suggestion", review_fragments(result)[0])
                self.assertNotIn(
                    "suggestion", review_fragments(result + "\n" + result, layout)[0]
                )

    def test_deliberate_codes_or_conflicting_reads_have_no_proposal(self):
        with patch("provider.reread_strip", return_value=None):
            for label in ("Bo0k411", "Cartl01"):
                image, quad = render(label)
                self.assertIsNone(code_evidence(image, quad, label))
        image, quad = render("Cart108")
        with patch("provider.windows_ocr") as factory:
            engine = factory.return_value
            good = ([["Cart108", 0.99]], None)
            for other in (
                ([["Cart109", 0.99]], None),
                ([["Cart108", 0.81]], None),
                RuntimeError(),
            ):
                engine.side_effect = [good, other]
                self.assertIsNone(code_evidence(image, quad, "Cartl08"))
            engine.side_effect = [good, good]
            self.assertEqual(code_evidence(image, quad, "Cartl08"), "repeatReading")

    def test_duplicate_line_positions_survive_markdown_hard_breaks(self):
        line = "The same sentence appears twice."
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "line.png"
            render("Sample")[0].save(path)
            out = Path(tmp) / "export/1"
            out.mkdir(parents=True)
            with patch(
                "convert.recognize", return_value=line + "\n" + line + "\nOther text"
            ):
                convert(
                    path, out, {"mode": "auto", "name": path.name, "structure": True}
                )
            md = (out / "document.md").read_text(encoding="utf-8")
            report = json.loads((out / "report.json").read_text(encoding="utf-8"))
            finding = report["images"][0]["checks"][0]
            self.assertEqual(finding["reason"], "duplicateLine")
            self.assertEqual(finding["offsets"], [md.rindex(line)])
            self.assertIn(line + "  \n" + line + "  \nOther text", md)
