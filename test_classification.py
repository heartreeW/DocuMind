"""Offline route and source fidelity regression checks."""

import io
import json
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf as pdf
from PIL import Image, ImageDraw

from convert import convert
from fidelity import OcrMarks, differences, prefer_rescan, review_fragments
from inspection import HeaderOCR, classification, inspect_file


class ClassificationTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def pdf_pages(self, *pages):
        path = self.root / "sample.pdf"
        with pdf.open() as doc:
            for text in pages:
                page = doc.new_page(width=600, height=800)
                if callable(text):
                    text(page)
                elif text:
                    page.insert_text((40, 38), text, fontsize=10)
            doc.save(path)
        return path

    @staticmethod
    def preface():
        return [
            "This page lists prior account information and includes a private total.\n"
            * 48
        ] * 8

    def test_late_evidence_across_selected_pages(self):
        for first, last, kind in (
            ("Abstract\nResearch text", "References", "docPaper"),
            ("Service Agreement\nBetween A and B", "Signatures", "docContract"),
        ):
            with self.subTest(kind=kind):
                path = self.pdf_pages(*self.preface(), first, "Appendix", last)
                for tables in (False, True):
                    result = inspect_file(path, count_tables=tables)
                    self.assertGreater(result["characters"], 24000)
                    self.assertEqual(result["documentType"], kind)
                    self.assertEqual(classification(result)["documentType"], kind)
                    self.assertEqual(result["suggestedMode"], "faithful")
                    self.assertFalse(result["ocr"])
                    self.assertNotIn("private", json.dumps(result))
                for omitted in (9, 11):
                    selected = [p for p in range(1, 12) if p != omitted]
                    self.assertEqual(
                        inspect_file(path, pages=selected)["documentType"], "docText"
                    )

    def test_contract_with_signature_beyond_prefix(self):
        path = self.pdf_pages(
            "Service Agreement\nBetween A and B", *self.preface(), "Signatures"
        )
        self.assertEqual(inspect_file(path)["documentType"], "docContract")
        path = self.pdf_pages(
            "The agreement between clients includes termination conditions."
        )
        self.assertEqual(inspect_file(path)["documentType"], "docText")

    def test_table_with_nonacademic_caption(self):
        def art(page):
            page.insert_text(
                (40, 55), "Abstract art collection\nReferences available on request"
            )
            for i in range(4):
                page.draw_line((40, 110 + i * 30), (490, 110 + i * 30))
                page.draw_line((40 + i * 150, 110), (40 + i * 150, 200))
            for row, cells in enumerate(
                (
                    ("Code", "Item", "Amount"),
                    ("01", "Alpha", "1200"),
                    ("02", "Beta", "900"),
                )
            ):
                for col, value in enumerate(cells):
                    page.insert_text(
                        (48 + col * 150, 128 + row * 30), value, fontsize=10
                    )

        path = self.pdf_pages(art)
        info = inspect_file(path)
        self.assertEqual(info["tables"], 1)
        self.assertEqual(info["documentType"], "docTable")
        self.assertFalse(info["ocr"])
        self.assertEqual(
            inspect_file(path, count_tables=False)["documentType"], "docText"
        )
        # Auto conversion counts grids in its own pass. The final report must
        # agree with the preflight without a second table scan or model calls.
        out = self.root / "export/1"
        out.mkdir(parents=True)
        with patch("convert.recognize") as ocr:
            convert(path, out, {"name": path.name, "mode": "auto"})
        ocr.assert_not_called()
        report = json.loads((out / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["classification"]["documentType"], "docTable")
        path = self.pdf_pages("Abstract", art, "6. References")
        self.assertEqual(inspect_file(path)["documentType"], "docPaper")

    @staticmethod
    def overlay(page, *, hidden=True):
        stream = io.BytesIO()
        image = Image.new("RGB", (600, 800), "white")
        ImageDraw.Draw(image).text((42, 200), "Scanned body", fill="black")
        image.save(stream, format="PNG")
        page.insert_image(page.rect, stream=stream.getvalue())
        page.insert_text((44, 35), "Title")
        page.insert_text((42, 212), "Scanned body", render_mode=3 if hidden else 0)

    def test_annotation_over_hidden_body(self):
        path = self.pdf_pages(
            self.overlay, lambda page: self.overlay(page, hidden=False)
        )
        annotated = inspect_file(path, pages=[1])
        visible = inspect_file(path, pages=[2])
        self.assertEqual(annotated["documentType"], "docMixed")
        self.assertEqual(annotated["mixedOverlays"], 1)
        self.assertEqual(visible["documentType"], "docText")
        for info in (annotated, visible):
            self.assertTrue(info["ocr"])
            self.assertEqual(info["suggestedMode"], "auto")
            self.assertEqual(info["pdfMixed"], 0)
            self.assertEqual(info["scans"], 0)
            self.assertNotIn("ocrLayers", info)

    def test_empty_separator_does_not_change_native_type_or_ocr_policy(self):
        path = self.pdf_pages("Abstract\nPrivate text", "", "References", self.overlay)
        info = inspect_file(path, pages=[1, 2, 3])
        self.assertEqual(info["documentType"], "docPaper")
        self.assertEqual(info["scans"], 1)
        self.assertTrue(info["ocr"])
        self.assertTrue(info["canAnalyze"])
        self.assertFalse(HeaderOCR(info).enabled)
        self.assertEqual(inspect_file(path, pages=[1, 2])["documentType"], "docText")
        self.assertEqual(inspect_file(path)["documentType"], "docMixed")

    def test_paper_across_pages(self):
        path = self.root / "pages.pdf"
        with pdf.open() as doc:
            for text in ["Abstract\nPrivate sample", "Introduction", "References"]:
                doc.new_page().insert_text((20, 60), text)
            doc.save(path)
        info = inspect_file(path, pages=[1, 3])
        self.assertEqual(info["pages"], 2)
        self.assertEqual(info["documentType"], "docPaper")
        self.assertEqual(info["suggestedMode"], "faithful")
        self.assertNotIn("Private", json.dumps(info))
        self.assertEqual(inspect_file(path, pages=[1, 2])["documentType"], "docText")
        for invalid in [[0], [1, 1], [4], [], [True]]:
            with self.assertRaises(ValueError):
                inspect_file(path, pages=invalid)

    def test_mixed_and_hidden_layers(self):
        path = self.root / "scan.pdf"
        stream = io.BytesIO()
        Image.new("RGB", (300, 400), "white").save(stream, format="PNG")
        with pdf.open() as doc:
            for index in range(3):
                page = doc.new_page(width=300, height=400)
                if index != 1:
                    page.insert_image(page.rect, stream=stream.getvalue())
                if index:
                    page.insert_text(
                        (20, 50), "Text", render_mode=3 if index == 2 else 0
                    )
            doc.save(path)
        for count in (True, False):
            self.assertEqual(
                inspect_file(path, count_tables=count)["documentType"], "docMixed"
            )
            info = inspect_file(path, count_tables=count, pages=[1, 3])
            self.assertEqual(info["documentType"], "docScan")
            self.assertTrue(info["ocr"])
            self.assertEqual(info["ocrLayers"], 1)
            self.assertEqual(info["suggestedMode"], "auto")

    def test_contract_with_split_runs(self):
        path = self.root / "report.docx"
        with zipfile.ZipFile(path, "w") as doc:
            doc.writestr(
                "word/document.xml",
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                "<w:p><w:r><w:t>采购合</w:t><w:t>同</w:t></w:r></w:p>"
                "<w:p><w:r><w:t>甲方与乙方</w:t></w:r></w:p>"
                "<w:p><w:r><w:t>" + "其他内容" * 6500 + "</w:t></w:r></w:p>"
                "<w:p><w:r><w:t>第一条 违约条款</w:t></w:r></w:p></w:document>",
            )
        data = inspect_file(path)
        self.assertEqual(data["documentType"], "docContract")
        self.assertEqual(data["paragraphs"], 4)
        self.assertNotIn("违约", str(data))

    def test_multi_signal_and_locale(self):
        for text in (
            "Rental agreement\nBetween two parties\nTermination",
            "Service Agreement between Buyer and Seller\nSignatures",
            "This agreement is made between Buyer and Seller\nTermination",
            "Agreement No. 001\nParty A and Party B\nEffective date",
            "Contrat\nEntre les parties\nRésiliation",
            "Mietvertrag\nzwischen A und B\nKündigung",
            "Contratto\ntra le parti\nFirma",
            "契約書\n甲と乙\n第一条",
            "協議書\n甲方\n第一條",
        ):
            self.assertEqual(classification({}, text)["documentType"], "docContract")
        for text in ("Abstract art", "References", "sign the agreement", "甲方与乙方"):
            self.assertEqual(classification({}, text)["documentType"], "docText")
        self.assertEqual(classification({"sheets": 1})["documentType"], "docTable")
        self.assertEqual(classification({"slides": 1})["documentType"], "docSlides")
        for text in (
            "Abstract\n7. References",
            "Résumé\nBibliographie",
            "Abstract\nBibliography",
            "摘要\n關鍵字：文字辨識",
            "摘 要\n参考文献 [1]",
            "抄録\nキーワード: OCR",
        ):
            self.assertEqual(classification({}, text)["documentType"], "docPaper")

    def test_image_refinement_reuses_ocr(self):
        path = self.root / "image.png"
        Image.new("RGB", (100, 120), "white").save(path)
        info = inspect_file(path)
        self.assertEqual(info["documentType"], "docImage")
        text = "Workflow\n01 Image\n02 Analyze\n03 Markdown"
        self.assertEqual(classification(info, text)["documentType"], "docInfographic")
        self.assertEqual(
            classification(info, "List\n1. red\n2. green\n3. blue")["documentType"],
            "docImage",
        )

    def mastheads(self):
        path = self.root / "headers.pdf"
        stream = io.BytesIO()
        Image.new("RGB", (160, 32), "silver").save(stream, format="PNG")
        with pdf.open() as doc:
            for title in ("Research Group", "Research Group", "Another Group"):
                page = doc.new_page(width=600, height=800)
                page.insert_image((40, 20, 120, 36), stream=stream.getvalue())
                page.insert_text((145, 32), title)
                page.insert_text(
                    (40, 140),
                    "Abstract\n"
                    + "Experimental evidence and comparison.\n" * 5
                    + "References",
                )
            doc.save(path)
        return path

    def test_reuse_requires_repeated_header_and_exact_visible_text(self):
        path = self.mastheads()
        info = inspect_file(path)
        self.assertEqual(info["documentType"], "docPaper")
        cache = HeaderOCR(info)
        with pdf.open(path) as doc:
            for i, page in enumerate(doc):
                block = next(
                    b for b in page.get_text("dict")["blocks"] if b["type"] == 1
                )
                text = page.get_text()
                candidate = cache.candidate(page, block, text)
                self.assertEqual(candidate.repeated(), i == 1)
                self.assertFalse(candidate.record("Research"))
                self.assertFalse(candidate.record("Research Group 1"))
                self.assertEqual(candidate.record("Research Group"), i != 2)
                for variant in (
                    dict(block, width=32, height=32),
                    dict(block, bbox=(40, 20, 56, 36)),
                    dict(block, bbox=(40, 250, 120, 266)),
                    dict(block, width=1200, height=240),
                    dict(block, mask=b"mask"),
                ):
                    self.assertIsNone(cache.candidate(page, variant, text))
                for other in (
                    None,
                    dict(info, ocrLayers=1),
                    dict(info, documentType="docImage"),
                ):
                    self.assertIsNone(HeaderOCR(other).candidate(page, block, text))

    def test_auto_header_dedup_preserves_original_assets_and_explicit_modes(self):
        path = self.mastheads()
        for mode in ("auto", "offline", "custom"):
            with self.subTest(mode=mode):
                out = self.root / mode / "export/1"
                out.mkdir(parents=True)
                with patch("convert.recognize", return_value="Research Group") as ocr:
                    convert(
                        path,
                        out,
                        {
                            "name": path.name,
                            "mode": mode,
                            "provider": "local",
                            "ocr": True,
                            "native": True,
                            "extract": True,
                        },
                    )
                md = (out / "document.md").read_text(encoding="utf-8")
                items = json.loads((out / "report.json").read_text(encoding="utf-8"))[
                    "images"
                ]
                self.assertEqual(len(items), 3)
                self.assertEqual(md.count("](assets/"), 3)
                for item in items:
                    self.assertTrue((out / item["path"]).is_file())
                self.assertEqual(md.count("Another Group"), 1)
                self.assertEqual(md.count("Research Group"), 3 if mode == "auto" else 5)
                self.assertEqual(ocr.call_count, 2 if mode == "auto" else 3)
                flags = [item.get("duplicateHeader", False) for item in items]
                self.assertEqual(
                    flags, [True, True, False] if mode == "auto" else [False] * 3
                )


class ReviewSafetyTests(unittest.TestCase):
    def test_longer_scan_cannot_drop_or_exchange_single_digit_clauses(self):
        source = "The parties shall not change clauses 1 and 2 before renewal"
        extra = " The annex describes the original agreement and details further obligations for all parties."
        for changed in ("clauses 2 and 1", "clauses 1 and 3"):
            self.assertFalse(
                prefer_rescan(
                    source, source.replace("clauses 1 and 2", changed) + extra
                )
            )
        self.assertFalse(prefer_rescan(source, source.replace("not ", "") + extra))

    def test_small_changes_do_not_override_text(self):
        for source, answer in (
            ("approved", "denied"),
            (
                "the parties shall not amend the agreement",
                "the parties shall amend the agreement",
            ),
            ("供应商不得将数据对外披露", "供应商得将数据对外披露"),
            ("the following text", "the following text text"),
            ("(USD 1,000.00)", "USD 1,000.00"),
            ("− ¥50", "¥50"),
            ("- 25.30", "25.30"),
            ("≤ 5%", "≥ 5%"),
            ("± 1.2", "+ 1.2"),
            ("0,125", "0125"),
        ):
            self.assertTrue(differences(source, answer))
        self.assertFalse(differences("收入 1,000 元", "收入 1000 元"))
        self.assertFalse(differences("≤ 5%", "<= 5%"))
        self.assertFalse(differences("line one\nline two", "line one line two"))

    def test_review_only_exact_adjacent_duplicate(self):
        line = "A repeated sentence here."
        for separator in ("\n\n", "\nOther\n"):
            self.assertEqual(review_fragments(line + separator + line), [])
        data = f"🎯 2O2S年 �\n{line}\n{line}\n{line}"
        checks = review_fragments(data)
        marks = OcrMarks()
        self.assertEqual(marks.resolve(marks.mark(data, checks)), data)
        self.assertEqual(checks[0]["suggestion"], "2025")
        self.assertEqual(checks[1]["reason"], "missingGlyph")
        self.assertEqual(checks[2]["reason"], "duplicateLine")
        self.assertEqual(
            checks[2]["offsets"],
            [data.index(line) + len(line) + 2, data.rindex(line) + 1],
        )
        self.assertFalse(prefer_rescan(line, line + "\n" + line))
        self.assertFalse(
            review_fragments(
                "Total\nTotal\n| long repeating row |\n| long repeating row |"
            )
        )
