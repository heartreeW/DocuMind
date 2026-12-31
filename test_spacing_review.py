"""Read-only spacing review on synthetic Latin labels and intentional IDs."""

import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image, ImageFilter

from check_identifiers import render
from convert import convert
from fidelity import OcrMarks
from ocr_geometry import focus_checks
from spacing_review import flag_missing_space, flag_spacing


def sample(printed, font="helv", size=18):
    page, _ = render(font, size, printed)
    buf = io.BytesIO()
    page.filter(ImageFilter.GaussianBlur(1.05)).save(buf, "JPEG", quality=55)
    with Image.open(io.BytesIO(buf.getvalue())) as jpeg:
        gray = jpeg.convert("L")
    l, t, r, b = gray.point([255] * 150 + [0] * 106).getbbox()
    return gray.crop((l - 5, t - 4, r + 5, b + 4))


def review(image, text):
    checks = []
    flag_missing_space(image, [{"text": text, "bounds": [0, 0, 1, 1]}], text, checks)
    return checks


class SpacingReview(unittest.TestCase):
    def test_trailing_letter_needs_alternate_reading_and_tight_spacing(self):
        for printed, competing, expected in (
            ("Shelflo1", True, True),
            ("Shelflo1", False, False),
            ("Shelflo l", True, False),
            ("Shelflo I", True, False),
            ("Shelflo 1", True, False),
        ):
            with self.subTest(printed=printed, competing=competing):
                image = sample(printed, "tibi", 27)
                line = "Shelflo l"
                row = {"text": line, "bounds": [0, 0, 1, 1], "possibleOne": competing}
                checks = []
                flag_spacing(image, [row], line, checks)
                self.assertEqual(bool(checks), expected)
                if expected:
                    mark = OcrMarks()
                    raw = "📄\n" + line + "  \nOther " + line
                    self.assertEqual(mark.resolve(mark.mark(raw, checks)), raw)
                    self.assertEqual(checks[0]["offsets"], [3])
                    self.assertIn("region", checks[0])
                    self.assertNotIn("suggestion", checks[0])
                    for layout, text in (
                        ([row, row], line),
                        ([row], line + "\n" + line),
                    ):
                        pending = []
                        flag_spacing(image, layout, text, pending)
                        self.assertEqual(pending, [])

    def test_markdown_and_original_image_survive_a_review(self):
        token = "Office401"

        def ocr(_config, _path, *, layout):
            layout.append({"text": token, "bounds": [0, 0, 1, 1], "x": 0.5, "y": 0.5})
            return token

        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "label.png"
            sample("Office 401").save(path)
            out = path.parent / "export" / "1"
            out.mkdir(parents=True)
            with patch("convert.recognize", side_effect=ocr):
                convert(path, out, {"name": path.name, "mode": "auto", "lang": 1})
            item = json.loads((out / "report.json").read_text(encoding="utf8"))[
                "images"
            ][0]
            self.assertEqual(item["text"], token)
            self.assertEqual(path.read_bytes(), (out / item["path"]).read_bytes())
            markdown = (out / "document.md").read_text(encoding="utf8")
            self.assertIn(token, markdown)
            self.assertNotIn("Office 401", markdown)
            (check,) = item["checks"]
            self.assertEqual(check["reason"], "missingSpace")
            self.assertNotIn("suggestion", check)
            self.assertEqual(check["offsets"], [markdown.index(token)])

    def test_blurred_ligatures_and_digit_gaps_are_review_only(self):
        for font in ("cour", "helv", "tiro", "hebo", "coit"):
            with self.subTest(font=font):
                image = sample("Office 401", font)
                token = "office401" if font == "cour" else "Office401"
                text = "📄\n" + token + "\n"
                row = {"text": token, "bounds": [0, 0, 1, 1]}
                checks = []
                flag_missing_space(image, [row], text, checks)
                self.assertEqual(
                    checks,
                    [{"text": token, "reason": "missingSpace", "evidence": "wordGap"}],
                )
                focus_checks(checks, [row], image.size)
                marks = OcrMarks()
                self.assertEqual(marks.resolve(marks.mark(text, checks)), text)
                self.assertEqual(checks[0]["offsets"], [3])
                self.assertIn("region", checks[0])
                self.assertNotIn("suggestion", checks[0])
                self.assertEqual(row["text"], token)

    def test_contiguous_ids_and_sloping_letters(self):
        for font, size, token in (
            ("cobi", 22, "Level777"),
            ("helv", 18, "Office401"),
            ("tiro", 18, "Room101"),
            ("cour", 27, "Level101"),
            ("coit", 18, "Hall111"),
            ("hebo", 22, "Gate014"),
        ):
            with self.subTest(token=token, font=font):
                self.assertEqual(review(sample(token, font, size), token), [])

    def test_inconsistent_geometry_and_unrelated_regions(self):
        original = sample("Room 305", "helv", 25)
        self.assertTrue(review(original, "Room305"))
        prefix = sample("Room", "helv", 25)
        suffix = sample("305", "helv", 14)
        mixed = Image.new("L", (prefix.width + 9 + suffix.width, prefix.height), 255)
        mixed.paste(prefix)
        mixed.paste(suffix, (prefix.width + 9, prefix.height - suffix.height))
        for frame in (
            original.rotate(5, expand=True, fillcolor=255),
            original.rotate(-5, expand=True, fillcolor=255),
            original.resize((66, 13)),
            Image.new("L", original.size, 255),
            original.point(lambda v: 140 + v * 0.4),
            mixed,
            sample("Room     305"),
            sample("Ro om305"),
            sample("Room3 05"),
        ):
            self.assertEqual(review(frame, "Room305"), [])

    def test_ambiguous_or_non_standalone_text_is_skipped(self):
        token = "Office401"
        row = {"text": token, "bounds": [0, 0, 1, 1]}
        image = sample("Office 401")
        for tokenized in (
            "Office 401",
            "Office-401",
            "Office.401",
            "Office401!",
            "See Office401",
            "Office401A",
            "O0ffice401",
            "00401401",
        ):
            self.assertEqual(review(image, tokenized), [])
        for rows, reading in (
            ([row], "See " + token),
            ([row], token + "\nSee " + token),
            ([row, {"text": "See " + token}], token),
            ([row, row], token),
            ([{"text": token}], token),
            ([{**row, "bounds": [0, 0, float("nan"), 1]}], token),
            ([{**row, "bounds": [1, 0, 0, 1]}], token),
        ):
            checks = []
            flag_missing_space(image, rows, reading, checks)
            self.assertEqual(checks, [])
        prior = {"text": token, "reason": "ambiguousCode"}
        checks = [prior]
        flag_missing_space(image, [row], token, checks)
        self.assertEqual(checks, [prior])

    def test_limit_per_image(self):
        image = sample("Station 582")
        rows = [
            {"text": f"Station{i}", "bounds": [0, 0, 1, 1]} for i in range(200, 400)
        ]
        text = "\n".join(row["text"] for row in rows)
        with patch("spacing_review._word_gap", return_value=False) as probe:
            flag_missing_space(image, rows, text, [])
        self.assertEqual(probe.call_count, 32)
