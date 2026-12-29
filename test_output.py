import json
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf
from PIL import Image, ImageDraw

from convert import convert
from fidelity import review_fragments
from markdown_output import LOCALES, detect_language, simple_flow
from server import pack


class OutputTests(unittest.TestCase):
    def test_language_samples(self):
        samples = (
            "这是文档处理流程的测试图片",
            "A simple content workflow for writers and illustrators",
            "画像を読み取ってテキストに変換します",
            "Le document présente une méthode simple pour les utilisateurs.",
            "Questo documento descrive un metodo semplice per tutti gli utenti.",
            "Diese Anleitung erklärt die Verarbeitung von Bildern und Dokumenten.",
            "這是文件處理流程的測試圖片",
        )
        self.assertEqual(tuple(map(detect_language, samples)), LOCALES)
        self.assertEqual(detect_language("12345"), "en")

    def test_output_language_and_source(self):
        text = "A Simple AI Content Workflow"
        for settings, expected in [
            ({}, "![Image 1]"),
            ({"labelLanguage": "interface"}, "![图片 1]"),
            ({"labelLanguage": "de"}, "![Bild 1]"),
        ]:
            with self.subTest(settings=settings), TemporaryDirectory() as tmp:
                src = Path(tmp) / "example.png"
                Image.new("RGB", (90, 80), "white").save(src)
                out = Path(tmp) / "export/1"
                out.mkdir(parents=True)
                with patch("convert.recognize", return_value=text):
                    convert(
                        src,
                        out,
                        {"name": src.name, "lang": 0, "mode": "auto", **settings},
                    )
                md = (out / "document.md").read_bytes().decode("utf-8")
                self.assertEqual(md, expected + "(assets/1.png)\n\n" + text)
                self.assertEqual(
                    json.loads((out / "report.json").read_text())["images"][0][
                        "status"
                    ],
                    "needs_review",
                )

    def test_export_without_assets(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "example.png"
            Image.new("RGB", (90, 80), "white").save(src)
            out = root / "export/1"
            out.mkdir(parents=True)
            with patch("convert.recognize", return_value="Original words"):
                convert(
                    src,
                    out,
                    {
                        "name": src.name,
                        "mode": "auto",
                        "includeImages": False,
                        "ocrLabel": True,
                        "qualityNotes": True,
                        "labelLanguage": "fr",
                    },
                )
            pack(root, [{"folder": "1", "ok": True, "includeImages": False}])
            with zipfile.ZipFile(root / "DocuMind.zip") as archive:
                self.assertFalse(any("assets/" in name for name in archive.namelist()))
                md = archive.read("1/document.md").decode()
                self.assertNotIn("assets/", md)
                self.assertIn("Texte de l’image", md)
                self.assertIn("Original words", md)
                self.assertIn("rapport de qualité", md)
            self.assertTrue((out / "assets/1.png").exists())

    def test_pdf_language(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            out = root / "export/1"
            out.mkdir(parents=True)
            src = root / "example.pdf"
            with pymupdf.open() as doc:
                doc.new_page().insert_text(
                    (25, 30), "A simple guide to writing and editing your documents."
                )
                doc.save(src)
            convert(src, out, {"name": src.name, "lang": 0, "mode": "auto"})
            self.assertTrue((out / "document.md").read_text().startswith("## Page 1"))

    def test_arrow_evidence(self):
        rows = [
            {"text": label, "x": x, "y": 0.5}
            for x, label in zip((0.15, 0.5, 0.85), ("One", "Two", "Three"), strict=True)
        ]
        im = Image.new("L", (600, 240), 255)
        self.assertIsNone(simple_flow(rows, im))
        draw = ImageDraw.Draw(im)
        for x in (195, 405):
            draw.line((x - 28, 120, x + 26, 120), fill=0, width=3)
        self.assertIsNone(simple_flow(rows, im))
        for x in (195, 405):
            draw.polygon([(x + 16, 113), (x + 16, 127), (x + 28, 120)], fill=0)
        self.assertEqual(simple_flow(rows, im), ("", "One → Two → Three"))
        self.assertEqual(
            [item["text"] for item in review_fragments("Check Al and MarkltDown")],
            ["Al", "MarkltDown"],
        )
