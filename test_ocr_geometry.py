"""Source crops and signed amounts use image evidence, not the active locale."""

import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf as pdf
from PIL import Image, ImageFilter

from convert import convert
from fidelity import review_fragments
from ocr_geometry import flag_digit_shapes, focus_checks, join_signs


def render(word, font="helv", size=19):
    with pdf.open() as doc:
        page = doc.new_page(width=245, height=80)
        page.insert_text((30, 55), word, fontname=font, fontsize=size)
        bitmap = page.get_pixmap(matrix=pdf.Matrix(2, 2)).tobytes()
    image = Image.open(io.BytesIO(bitmap)).convert("RGB")
    l, t, r, b = image.convert("L").point([255] * 135 + [0] * 121).getbbox()
    rect = [
        (l - 4) / image.width,
        (t - 3) / image.height,
        (r + 5) / image.width,
        (b + 4) / image.height,
    ]
    return image, {
        "x": (rect[0] + rect[2]) / 2,
        "y": (rect[1] + rect[3]) / 2,
        "bounds": rect,
        "text": word,
    }


class OcrGeometry(unittest.TestCase):
    def test_oval_warnings_locate_misreads_without_changing_mixed_codes(self):
        from fidelity import OcrMarks

        for printed, reading, font, evidence in (
            ("Proof203", "Pr00f203", "coit", "digitShapes"),
            ("Room302", "R00m302", "cour", "digitShapes"),
            ("Bloom310", "Bl00m310", "helv", "digitShapes"),
            ("Shelfl01", "Shelflo1", "tibi", "letterHeight"),
            ("Yell01", "Yello1", "helv", "letterHeight"),
        ):
            for source in (printed, reading):
                with self.subTest(source=source, reading=reading):
                    image, row = render(source, font, 27)
                    row["text"] = reading
                    checks = review_fragments(reading, [row])
                    self.assertFalse(checks)
                    flag_digit_shapes(image, [row], reading, checks)
                    flag_digit_shapes(image, [row], reading, checks)
                    self.assertEqual(len(checks), int(source != reading))
                    self.assertEqual(row["text"], reading)
                    if checks:
                        focus_checks(checks, [row], image.size)
                        marks = OcrMarks()
                        self.assertEqual(
                            marks.resolve(marks.mark(reading, checks)), reading
                        )
                        self.assertEqual(checks[0]["reason"], "ambiguousCode")
                        self.assertEqual(checks[0]["evidence"], evidence)
                        self.assertEqual(checks[0]["offsets"], [0])
                        self.assertIn("region", checks[0])
                        self.assertNotIn("suggestion", checks[0])

    def test_blurred_italic_loop_needs_visually_distinct_heights(self):
        for source in ("Storel01", "Storelo1"):
            image, row = render(source, "tibi", 27)
            buf = io.BytesIO()
            image.filter(ImageFilter.GaussianBlur(1.05)).save(buf, "JPEG", quality=55)
            with Image.open(buf) as blurred:
                checks = []
                row["text"] = "Storelo1"
                flag_digit_shapes(blurred, [row], row["text"], checks)
                self.assertEqual(len(checks), int(source == "Storel01"))

    def test_oval_warnings_skip_weak_references_and_repeated_tokens(self):
        for printed, reading in (
            ("Pro0f203", "Pr00f203"),
            ("Pr0of203", "Pr00f203"),
            ("Proof213", "Pr00f213"),
            ("Proof", "Pr00f"),
            ("Pablo1", "Pablo1"),
            ("ABCl01", "ABClo1"),
            ("Shelflx1", "Shelflo1"),
        ):
            with self.subTest(printed=printed):
                image, row = render(printed, "cour", 27)
                row["text"] = reading
                checks = []
                flag_digit_shapes(image, [row], reading, checks)
                self.assertFalse(checks)
        image, row = render("Shelfl01", "tibi", 27)
        reading = row["text"] = "Shelflo1"
        for layout, text in (
            ([row, row], reading),
            ([row, {"text": "Other " + reading}], reading),
            ([row], reading + "\n" + reading),
            ([row], "Check " + reading),
            ([{**row, "bounds": None}], reading),
            ([{**row, "bounds": [0, 0, 1, 0.02]}], reading),
        ):
            checks = []
            flag_digit_shapes(image, layout, text, checks)
            self.assertFalse(checks)

    def test_oval_candidates_share_the_existing_crop_budget(self):
        image, row = render("Proof203", "cour", 27)
        rows = [{**row, "text": f"Pr00f{n}0"} for n in range(10, 90)]
        text = "\n".join(r["text"] for r in rows)
        with patch.object(image, "crop", wraps=image.crop) as crop:
            flag_digit_shapes(image, rows, text, [])
            self.assertEqual(crop.call_count, 32)

    def test_verified_mixed_zero_needs_two_printed_references(self):
        for token in ("Go0d901", "Go0d 104", "Mo0n03", "Ro0m302"):
            with self.subTest(token=token):
                image, row = render(token, "cour", 34)
                checks = review_fragments(token)
                self.assertEqual(checks[0]["reason"], "ambiguousCode")
                flag_digit_shapes(image, [row], token, checks)
                self.assertEqual(checks, [])
                self.assertEqual(row["text"], token)

        # A correct reading of an intentional zero needs BOTH the taller
        # numeric exemplar and a separate lowercase o to settle the warning.
        for printed, detected in (
            ("Moon03", "Mo0n03"),
            ("M00n03", "Mo0n03"),
            ("Mo0n13", "Mo0n13"),
            ("Mo0n", "Mo0n"),
            ("Ma0n03", "Ma0n03"),
            ("Mo0n0", "Mo0n0"),
            ("Mo0n A04", "Mo0n A04"),
        ):
            with self.subTest(printed=printed):
                image, row = render(printed, "cour", 34)
                row["text"] = detected
                checks = review_fragments(detected)
                flag_digit_shapes(image, [row], detected, checks)
                self.assertEqual(
                    checks, [{"text": detected.split()[0], "reason": "ambiguousCode"}]
                )

    def test_intentional_mixed_codes_need_matching_and_contrasting_glyphs(self):
        for token, font, size, printed_variants in (
            ("Platel01", "cour", 27, ("Plate101", "PlateI01", "Platel0I", "Platel0l")),
            ("Travell01", "coit", 27, ("Travel101", "TravelI01", "Travell0I")),
            ("Co0k201", "heit", 22, ("Cook201", "C00k201", "CoOk201", "Ca0k201")),
        ):
            for printed in (token, *printed_variants):
                image, row = render(printed, font, size)
                row["text"] = token
                for blur in (False, True):
                    with self.subTest(token=token, printed=printed, blur=blur):
                        frame = (
                            image.filter(ImageFilter.GaussianBlur(1.05))
                            if blur
                            else image
                        )
                        checks = review_fragments(token, [row])
                        expected = [{"text": token, "reason": "ambiguousCode"}]
                        self.assertEqual(checks, expected)
                        flag_digit_shapes(frame, [row], token, checks)
                        self.assertEqual(checks, [] if printed == token else expected)
                        self.assertEqual(row["text"], token)

    def test_inconclusive_l_controls_keep_the_warning(self):
        for text, font in (
            ("Reportl01", "cour"),  # no other lowercase l
            ("Platel02", "cour"),  # no contrasting digit 1
            ("Platel02 10", "cour"),  # digit from another token
            ("PlateI01", "cour"),  # OCR returned a capital I
            ("Platel01", "helv"),  # undifferentiated vertical stem
        ):
            with self.subTest(text=text, font=font):
                image, row = render(text, font, 27)
                checks = review_fragments(text, [row])
                flag_digit_shapes(image, [row], text, checks)
                self.assertEqual(
                    checks, [{"text": text.split()[0], "reason": "ambiguousCode"}]
                )

    def test_mixed_codes_cannot_clear_repeated_or_unlocated_warning(self):
        for token, suggestion in (("Mo0n03", "Moon03"), ("Platel01", "Plate101")):
            with self.subTest(token=token):
                self.check_unconfirmed_code(token, suggestion)

    def check_unconfirmed_code(self, token, suggestion):
        image, row = render(token, "cour", 34)
        for layout, reading in (
            ([row], token + "\n" + token),
            ([row, {"text": token}], token),
            ([row], "Check " + token),
            ([{**row, "bounds": None}], token),
            ([{**row, "bounds": [0, 0, 0.01, 0.01]}], token),
        ):
            checks = review_fragments(reading)
            flag_digit_shapes(image, layout, reading, checks)
            self.assertEqual(len(checks), 1)
        proposal = {"text": token, "reason": "ambiguousCode", "suggestion": suggestion}
        evidence = {"text": token, "reason": "ambiguousCode", "evidence": "digitShapes"}
        unrelated = {"text": token, "reason": "duplicateLine"}
        checks = [*review_fragments(token), proposal, unrelated, evidence]
        flag_digit_shapes(image, [row], token, checks)
        self.assertEqual(checks, [proposal, unrelated, evidence])

    def test_distinct_digit_shapes_never_generate_a_replacement(self):
        from fidelity import OcrMarks

        for original in ("Group101", "Groupl01", "GroupI01"):
            with self.subTest(original=original):
                img, row = render(original, "cour", 34)
                text = row["text"] = "Group101"
                checks = []
                flag_digit_shapes(img, [row], text, checks)
                focus_checks(checks, [row], img.size)
                marks = OcrMarks()
                self.assertEqual(marks.resolve(marks.mark(text, checks)), text)
                self.assertEqual(len(checks), int(original != text))
                if checks:
                    self.assertEqual(checks[0]["evidence"], "digitShapes")
                    self.assertEqual(checks[0]["offsets"], [0])
                    self.assertIn("region", checks[0])
                    self.assertNotIn("suggestion", checks[0])

    def test_signed_decimal_preserves_printed_spaces(self):
        for font in ("helv", "tiro", "cour"):
            for printed in ("+12.50", "-18.75", "+20.25"):
                for gap in ("", " "):
                    with self.subTest(font=font, printed=printed, gap=gap):
                        image, row = render(printed[0] + gap + printed[1:], font)
                        original = row["text"] = printed[0] + " " + printed[1:]
                        rows, value, n = join_signs(
                            image, [row], "before\n" + original + "\n"
                        )
                        if font == "helv" or gap:
                            self.assertEqual(n, 0 if gap else 1)
                        self.assertEqual(value, "before\n" + rows[0]["text"] + "\n")
                        self.assertEqual(row["text"], original)
                        self.assertEqual(rows[0]["text"], printed if n else original)

    def test_ambiguous_and_repeated_rows_retained(self):
        image, row = render("+12.50")
        row["text"] = "+ 12.50"
        for word in (
            "1 + 12.50",
            "- 12.50",
            "+ 1,234.56",
            "+ 12.5",
            "+ 1250",
            "=+ 12.50",
            "+\n12.50",
        ):
            self.assertEqual(
                join_signs(image, [{**row, "text": word}], word)[1:], (word, 0)
            )
        for rows, text in (([row, row], row["text"]), ([row], "+ 12.50\n+ 12.50")):
            self.assertEqual(join_signs(image, rows, text)[1:], (text, 0))
        for bounds in (
            [],
            None,
            [0, 0, float("nan"), 1],
            [1, 0, 0, 1],
            [-1, 0, 1, 1],
            [True, 0, 1, 1],
        ):
            self.assertEqual(
                join_signs(image, [{**row, "bounds": bounds}], row["text"])[2], 0
            )

    def test_focused_line_only_when_unique(self):
        image, row = render("Amount 1O0.50")
        for layout, visible in (
            ([row], True),
            ([row, row], False),
            ([row, {"text": "1O0.50"}], False),
            ([{**row, "bounds": None}], False),
        ):
            checks = review_fragments(row["text"])
            focus_checks(checks, layout, image.size)
            self.assertEqual(len(checks), 1)
            self.assertEqual("region" in checks[0], visible)
            self.assertEqual("rect" in checks[0], visible)
            if visible:
                x, y, w, aspect = checks[0]["region"]
                l, t, r, b = checks[0]["rect"]
                self.assertTrue(0 <= x <= l < r <= x + w <= 1)
                self.assertTrue(0 <= y <= t < b <= 1)
                self.assertGreater(aspect, 1)
                self.assertGreaterEqual(y + w * image.width / aspect / image.height, b)

    def test_conversion_retains_initial_reading_and_faithful_mode(self):
        image, row = render("+12.50")
        row["text"] = "+ 12.50"

        def ocr(_config, _file, *, layout):
            layout.append(row)
            return row["text"]

        for mode, structure, n in (
            ("auto", True, 1),
            ("faithful", True, 0),
            ("auto", False, 0),
        ):
            with (
                self.subTest(mode=mode, structure=structure),
                TemporaryDirectory() as tmp,
            ):
                p = Path(tmp) / "label.png"
                image.save(p)
                out = p.parent / "export" / "1"
                out.mkdir(parents=True)
                with patch("convert.recognize", side_effect=ocr):
                    convert(
                        p,
                        out,
                        {
                            "name": p.name,
                            "mode": mode,
                            "structure": structure,
                            "lang": 1,
                        },
                    )
                report = json.loads((out / "report.json").read_text(encoding="utf8"))
                item = report["images"][0]
                self.assertEqual(item.get("joinedSigns", 0), n)
                if n:
                    self.assertEqual(item["originalReading"], "+ 12.50")
                self.assertEqual(item["text"], "+12.50" if n else "+ 12.50")
                self.assertIn(
                    item["text"], (out / "document.md").read_text(encoding="utf8")
                )
                self.assertEqual((out / item["path"]).read_bytes(), p.read_bytes())
