"""Benchmark validation without a real OCR runtime or private examples."""

import itertools
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw

from check_identifiers import baseline, cases, evaluate, render, stress_cases, summarize


def case(source, reading, offsets=(), text="", suggestion="", invalid_crop=False):
    # A synthetic single-line ink band with known character boundaries.
    width = 10 * len(source)
    image = Image.new("L", (width, 40), 255)
    ImageDraw.Draw(image).rectangle((1, 11, width - 2, 29), fill=0)
    check = {
        "offsets": list(offsets),
        "text": text,
        "suggestion": suggestion,
        "rect": [0, 0.2, 1, 0.8] if not invalid_crop else [0, 0, 1, 0.1],
        "region": [0, 0.2, 1, width / 24],
    }
    findings = evaluate(
        source, reading, [check] if text else [], image, list(range(0, width + 1, 10))
    )
    return {"source": source, "reading": reading, "findings": findings}


class IdentifierBenchmarkTests(unittest.TestCase):
    def test_stress_baseline_requires_distinct_image_effects(self):
        rows = [
            {
                "font": f,
                "size": s,
                "source": t,
                "reading": t,
                "effect": e,
                "findings": [],
            }
            for f, s, t, e in stress_cases()
        ]
        self.assertEqual(len(rows), 288)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "stress.json"
            path.write_text(json.dumps({"rows": rows}), encoding="utf-8")
            self.assertEqual(baseline(path, True)["raw_accuracy"]["hits"], 288)
            with self.assertRaises(ValueError):
                baseline(path)
            rows[-1]["effect"] = "plain"
            path.write_text(json.dumps({"rows": rows}), encoding="utf-8")
            with self.assertRaises(ValueError):
                baseline(path, True)

    def test_exact_corpus_and_rendering(self):
        corpus = list(cases())
        self.assertEqual(len(corpus), 180)
        self.assertEqual(len(set(corpus)), 180)
        for font in ("cour", "tiro", "helv"):
            image, edges = render(font, 34, "Meeting ro0m 301")
            self.assertEqual(image.size, (1300, 300))
            self.assertEqual(len(edges), len("Meeting ro0m 301") + 1)
            self.assertTrue(all(a < b for a, b in itertools.pairwise(edges)))

    def test_same_token_twice_uses_exact_offsets(self):
        row = case("Row01 Row02", "Row01 Row01", [0, 6], "Row01", "Row02")
        result = summarize([row])
        self.assertEqual(result["metrics"]["candidate_precision"]["fraction"], 0.5)
        self.assertEqual(result["metrics"]["candidate_recall"]["fraction"], 1.0)
        self.assertEqual(len(result["wrong_candidates"]), 1)
        self.assertEqual(result["wrong_candidates"][0]["after"], "Row02 Row01")
        self.assertEqual(result["missed"], [])

    def test_utf16_and_distinct_error_categories(self):
        rows = [
            case("🎯 Box01", "🎯 BoxO1", [3], "BoxO1", "Box01"),
            case("Ro0m0", "Ro0m0", [0], "Ro0m0", "Room0"),
            case("Code10", "Codel0", [0], "Codel0"),
            case("Order10", "Order1O"),
        ]
        result = summarize(rows)
        metrics = result["metrics"]
        self.assertEqual(metrics["raw_accuracy"]["hits"], 1)
        self.assertEqual(metrics["highlight_precision"]["fraction"], 2 / 3)
        self.assertEqual(metrics["highlight_recall"]["fraction"], 2 / 3)
        self.assertEqual(metrics["candidate_precision"]["fraction"], 0.5)
        self.assertEqual(metrics["candidate_recall"]["fraction"], 1 / 3)
        self.assertEqual(metrics["correct_lines_flagged"], 1)
        self.assertEqual(result["wrong_candidates"][0]["source"], "Ro0m0")
        self.assertEqual(result["missed"][0]["source"], "Order10")
        self.assertEqual(result["misplaced"], [])

    def test_wrong_crop_and_missing_offset_are_distinct_from_ocr(self):
        rows = [
            case("Box01", "BoxO1", [0], "BoxO1", "Box01", invalid_crop=True),
            case("Key12", "KeyI2", [99], "KeyI2", "Key12"),
        ]
        result = summarize(rows)
        self.assertEqual(len(result["misplaced"]), 2)
        self.assertEqual(len(result["missed"]), 1)
        self.assertEqual(result["metrics"]["highlight_recall"]["hits"], 0)
        self.assertEqual(result["metrics"]["candidate_recall"]["hits"], 1)
        self.assertIsNone(result["metrics"]["highlight_precision"]["fraction"])

    def test_reject_mismatched_baseline(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "run.json"
            path.write_text(json.dumps({"rows": []}), encoding="utf-8")
            with self.assertRaises(ValueError):
                baseline(path)
