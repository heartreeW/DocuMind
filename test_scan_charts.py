"""Synthetic geometry and OCR alignment. No real documents or OCR service."""

import io
import json
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw, ImageFont

from chart_review import inspect_chart, number_reading, proposal
from scan_charts import chart_regions


def chart(
    *,
    bars=(145, 95, 54),
    axis=("84", "56", "28", "0"),
    labels=("72", "49", "12"),
    grid=True,
    radius=24,
):
    """Label text is deliberately independent of the column heights."""
    image = Image.new("RGB", (720, 360), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=18)
    boxes = []

    def write(x, y, value):
        if not value:
            return
        a, b, c, d = draw.textbbox((0, 0), value, font=font)
        draw.text((x - (a + c) / 2, y - (b + d) / 2), value, fill="#263646", font=font)
        boxes.append({"x": x / image.width, "y": y / image.height, "text": value})

    for n, value in enumerate(axis):
        y = 72 + 72 * n
        if grid:
            draw.line((96, y, 665, y), fill="#D5DDE0", width=2)
        write(72, y, value)
    for k, height in enumerate(bars):
        x = 184 + k * 188
        y = 288 - height
        draw.rectangle((x - radius, y, x + radius, 287), fill="#23749C")
        write(x, y - 17, labels[k])
    return image, boxes


class ChartRegionTests(unittest.TestCase):
    def test_wide_columns_with_no_ocr_are_only_candidates(self):
        image, _ = chart(radius=55)
        labels = chart_regions(image, [])
        self.assertEqual(len(labels), 7)
        for label in labels:
            self.assertEqual(label["text"], "")
            self.assertIsNone(label["index"])

    def test_only_existing_text_is_reported(self):
        image, boxes = chart()
        boxes[0]["text"] = "84|"
        subset = [boxes[i] for i in (5, 0, 2, 4)]
        labels = chart_regions(image, subset)
        self.assertEqual([b["kind"] for b in labels], ["axis"] * 4 + ["bar"] * 3)
        self.assertEqual(
            [b["text"] for b in labels], ["84|", "", "28", "", "72", "49", ""]
        )
        self.assertEqual([b["index"] for b in labels], [1, None, 2, None, 3, 0, None])
        self.assertEqual(len(json.loads(json.dumps(labels))), 7)
        for label, box in zip(labels, boxes, strict=True):
            l, t, r, b = label["bounds"]
            self.assertTrue(l <= box["x"] * image.width < r)
            self.assertTrue(t <= box["y"] * image.height < b)
            self.assertLess(
                image.crop(label["bounds"]).convert("L").getextrema()[0], 150
            )
            self.assertAlmostEqual(label["y"], box["y"], delta=0.008)

    def test_no_value_inferred_for_blank_tick_or_unlabelled_bar(self):
        image, boxes = chart(axis=("50", "40", "", "0"), labels=("", "18", "31"))
        self.assertEqual(
            [b["text"] for b in chart_regions(image, boxes)],
            ["50", "40", "0", "18", "31"],
        )
        image, boxes = chart(labels=("", "", ""))
        self.assertFalse(any(b["kind"] == "bar" for b in chart_regions(image, boxes)))

    def test_scaling_and_compression(self):
        image, boxes = chart()
        for scale in (1, 2):
            buf = io.BytesIO()
            image.resize((image.width * scale, image.height * scale)).save(
                buf, format="JPEG", quality=87
            )
            with Image.open(buf) as scaled:
                found = chart_regions(scaled, boxes)
                self.assertEqual([b["text"] for b in found], [b["text"] for b in boxes])

    def test_ambiguous_box_has_no_single_source(self):
        image, boxes = chart()
        boxes.append(dict(boxes[-1], text="42"))
        self.assertFalse(any(b["index"] in (6, 7) for b in chart_regions(image, boxes)))

    def test_rejects_decoration_and_uncertain_geometry(self):
        for values in (
            {"grid": False},
            {"bars": ()},
            {"bars": (95, 95, 95)},
            {"bars": (100, 60)},
            {"axis": ("", "", "", "")},
            {"axis": ("Jan", "Feb", "Mar", "Apr")},
        ):
            with self.subTest(values=values):
                self.assertEqual(chart_regions(*chart(**values)), [])
        image, boxes = chart()
        self.assertEqual(
            chart_regions(image.transpose(Image.Transpose.ROTATE_90), boxes), []
        )
        self.assertEqual(
            chart_regions(Image.new("RGB", (500, 220), "white"), boxes), []
        )
        self.assertEqual(chart_regions(image, boxes * 240), [])

    def test_table_and_tick_marks_are_not_labels(self):
        image, boxes = chart(axis=("", "", "", ""))
        draw = ImageDraw.Draw(image)
        for y in (72, 144, 216, 288):
            draw.line((75, y, 93, y), fill="black", width=2)
        self.assertEqual(chart_regions(image, boxes), [])
        image, boxes = chart(bars=())
        for x in (96, 206, 325, 435, 555, 665):
            ImageDraw.Draw(image).line((x, 72, x, 288), fill="black", width=2)
        self.assertEqual(chart_regions(image, boxes), [])


class ChartReviewTests(unittest.TestCase):
    def setUp(self):
        self.labels = [
            {"index": 0, "text": "84|", "kind": "axis", "candidate": "84"},
            {"index": 2, "text": "56", "kind": "axis", "candidate": "56"},
            {"index": None, "text": "", "kind": "axis", "candidate": "0"},
            {"index": 1, "text": "-7.5%", "kind": "bar", "candidate": "-7.5%"},
            {"index": None, "text": "", "kind": "bar", "candidate": "+12"},
        ]
        self.original = "84|  \n-7.5%  \n56"
        self.replacement = "84  \n56  \n0\n\n-7.5%  \n+12"

    def test_only_exact_block_matches_and_preserves_hard_break(self):
        for suffix in ("", " ", "  ", "  \nNext paragraph", "\n"):
            text = "Chart\n" + self.original + suffix
            patch = proposal(self.labels, text)
            self.assertEqual(
                patch, {"original": self.original, "replacement": self.replacement}
            )
            self.assertEqual(
                text.replace(patch["original"], patch["replacement"], 1),
                "Chart\n" + self.replacement + suffix,
            )
        for changed in (
            "1" + self.original,
            self.original + "7",
            self.original + "   ",
            self.original + " text",
            self.original.replace("  \n", "\n"),
            self.original + "  \n\n" + self.original,
        ):
            self.assertIsNone(proposal(self.labels, changed))

    def test_overlapping_duplicate_blocks_are_ambiguous(self):
        labels = [
            dict(row, text="10", candidate="10") if row["text"] else row
            for row in self.labels
        ]
        self.assertIsNone(proposal(labels, "  \n".join(["10"] * 4)))

    def test_no_proposal_for_conflicts_or_unverified_values(self):
        for index, candidate in (
            (0, "83"),
            (2, ""),
            (2, "A"),
            (2, "10\n11"),
            (3, "7.5%"),
            (3, "+7.5%"),
            (3, "-7.5"),
            (4, "?"),
        ):
            labels = [row.copy() for row in self.labels]
            labels[index]["candidate"] = candidate
            self.assertIsNone(proposal(labels, self.original))
        for source in ("|84|", "84||", "||84", "8|4"):
            labels = [row.copy() for row in self.labels]
            labels[0]["text"] = source
            self.assertIsNone(proposal(labels, self.original.replace("84|", source)))
        for source in ("84|", "|84"):
            labels = [row.copy() for row in self.labels]
            labels[0]["text"] = source
            self.assertIsNotNone(proposal(labels, self.original.replace("84|", source)))

    def test_no_change_for_weak_anchors_or_duplicate_indices(self):
        labels = [
            dict(row, index=0) if row["index"] == 1 else row for row in self.labels
        ]
        self.assertIsNone(proposal(labels, self.original))
        self.assertIsNone(
            proposal([dict(row, kind="axis") for row in self.labels], self.original)
        )
        self.assertIsNone(proposal(self.labels[:3], "84|  \n56"))
        labels = [
            dict(row, text=row["candidate"]) for row in self.labels if row["text"]
        ]
        self.assertIsNone(proposal(labels, self.original.replace("|", "")))

    @patch("chart_review.windows_ocr")
    def test_two_verified_reads_preserve_sign_units_and_leading_zeros(self, factory):
        image = Image.new("RGB", (20, 12), "white")
        engine = factory.return_value
        for token in ("0", "006", "−10.0", "-7.5%", "+12", "2,4%"):
            engine.reset_mock()
            engine.return_value = ([(token, 0.99)], None)
            self.assertEqual(number_reading(image), token)
            self.assertEqual(engine.call_count, 2)
            a, b = engine.call_args_list
            self.assertNotEqual(a.args[0], b.args[0])
            self.assertEqual(a.kwargs, b.kwargs)
            self.assertEqual(a.kwargs, {"use_det": False, "use_cls": False})

    @patch("chart_review.windows_ocr")
    def test_low_confidence_different_or_unreadable_crops_abstain(self, factory):
        image = Image.new("RGB", (16, 12), "white")
        engine = factory.return_value
        first = ([("-10", 0.997)], None)
        for second in (
            None,
            [],
            [("-10", 0.93)],
            [("-10", float("nan"))],
            [("10", 0.99)],
            [("-11", 0.99)],
            [("-1", 0.99), ("0", 0.99)],
        ):
            engine.side_effect = [first, (second, None)]
            self.assertEqual(number_reading(image), "")
        for text in ("O", "10|", "10 ", " 10", "10\n", "10 20", "12 USD", "1/2"):
            engine.side_effect = [([(text, 0.99)], None)] * 2
            self.assertEqual(number_reading(image), "")
        engine.reset_mock()
        self.assertEqual(number_reading(Image.new("L", (250, 200), "white")), "")
        engine.assert_not_called()

    def test_inspection_keeps_original_text_until_review(self):
        image, boxes = chart()
        subset = [boxes[i].copy() for i in (0, 4, 1, 2, 5)]
        subset[0]["text"] = "84|"
        original = "  \n".join(item["text"] for item in subset)
        answers = iter(box["text"] for box in boxes)
        result = inspect_chart(image, subset, original, lambda crop: next(answers))
        self.assertEqual(result["proposal"]["original"], original)
        self.assertEqual(
            result["proposal"]["replacement"], "84  \n56  \n28  \n0\n\n72  \n49  \n12"
        )
        self.assertEqual(subset[0]["text"], "84|")
        self.assertEqual(
            result["labels"][3], {"text": "", "candidate": "0", "kind": "axis"}
        )
        failed = inspect_chart(image, subset, original, lambda crop: "")
        self.assertIsNone(failed["proposal"])
        self.assertIsNone(
            inspect_chart(image, [], original, lambda crop: "")["proposal"]
        )
        self.assertIsNone(
            inspect_chart(
                Image.new("L", image.size, 255), [], original, lambda crop: self.fail()
            )
        )
