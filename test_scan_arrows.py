"""Offline geometric fixtures. No OCR engine or private test PDF is required."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image, ImageDraw, ImageFont

from convert import convert
from scan_arrows import restore_arrows


def sample(
    scale=1,
    *,
    align="middle",
    marks=("down",),
    labels=("Collect notes", "Generate Markdown"),
):
    image = Image.new("RGB", (440 * scale, 280 * scale), (242, 246, 245))
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=16 * scale)
    boxes = []
    for i, text in enumerate(labels):
        y = (60 + 80 * i) * scale
        x = (220 if align == "middle" else 80) * scale
        anchor = "mm" if align == "middle" else "lm"
        draw.text((x, y), text, fill="black", font=font, anchor=anchor)
        l, _, r, _ = draw.textbbox((x, y), text, font=font, anchor=anchor)
        boxes.append(
            {"x": (l + r) / 2 / image.width, "y": y / image.height, "text": text}
        )
    for i, kind in enumerate(marks):
        x = (220 if align == "middle" else 84) * scale
        y = (100 + 80 * i) * scale
        d = -1 if kind == "up" else 1

        def line(points, x=x, y=y, d=d):
            draw.line(
                [(x + dx * scale, y + dy * scale * d) for dx, dy in points],
                fill="black",
                width=scale,
            )

        if kind == "none":
            continue
        if kind == "margin":
            x = 30 * scale
        if kind not in {"vee", "dotted", "check"}:
            line([(0, -12), (0, 12)], x=x)
        if kind in ("down", "up", "margin", "vee", "second", "crossed", "dotted"):
            line([(-6, 6), (0, 12), (6, 6)], x=x)
        if kind == "dotted":
            line([(0, -12), (0, -5)])
        if kind == "hook":
            line([(0, 12), (6, 6)])
        if kind in ("crossed", "plus"):
            line([(-50, 0), (50, 0)])
        if kind == "tee":
            line([(-3, 10), (3, 10)])
        if kind == "check":
            line([(-5, 1), (0, 6), (8, -6)])
        if kind == "second":
            line([(40, -12), (40, 12)])
            line([(34, 6), (40, 12), (46, 6)])
    return image, boxes


class VerticalArrows(unittest.TestCase):
    def test_resolutions_directions_and_alignment(self):
        for scale in (1, 2, 3):
            for align in ("middle", "left"):
                with self.subTest(scale=scale, align=align):
                    labels = ("Collect notes", "Generate Markdown", "Store backup")
                    im, boxes = sample(
                        scale, align=align, marks=("down", "up"), labels=labels
                    )
                    md = "  \n".join(labels)
                    result, count = restore_arrows(im, boxes[::-1], md)
                    self.assertEqual(count, 2)
                    self.assertEqual(
                        result,
                        "Collect notes  \n↓  \nGenerate Markdown  \n↑  \nStore backup",
                    )
                    self.assertEqual(restore_arrows(im, boxes, result), (result, 0))

    def test_table_and_line_endings_are_unchanged(self):
        im, boxes = sample()
        prefix = "| Col | Other |\r\n| --- | --- |\r\n| 1 | 2 |\r\n\r\n"
        text = prefix + "Collect notes  \r\nGenerate Markdown  \r\n"
        result, count = restore_arrows(im, boxes, text)
        self.assertEqual(count, 1)
        self.assertEqual(result.replace("↓  \r\n", ""), text)

    def test_thin_glyph_on_shaded_page(self):
        # At small print sizes the stem may be a single gray pixel wide.
        image, boxes = sample(marks=("none",))
        draw = ImageDraw.Draw(image)
        draw.line((220, 90, 220, 108), fill=(115, 115, 115))
        draw.line([(216, 104), (220, 108), (224, 104)], fill=(65, 65, 65))
        for y in (86, 110):
            draw.line((0, y, 439, y), fill=(221, 225, 224))
        md = "Collect notes  \nGenerate Markdown"
        self.assertEqual(
            restore_arrows(image, boxes, md),
            ("Collect notes  \n↓  \nGenerate Markdown", 1),
        )

    def test_bars_partial_and_unrelated_shapes(self):
        md = "Collect notes\nGenerate Markdown"
        for kind in (
            "none",
            "shaft",
            "tee",
            "plus",
            "hook",
            "vee",
            "dotted",
            "check",
            "second",
            "crossed",
            "margin",
        ):
            with self.subTest(kind=kind):
                im, boxes = sample(marks=(kind,))
                self.assertEqual(restore_arrows(im, boxes, md), (md, 0))

    def test_markdown_requires_exact_adjacent_unique_anchors(self):
        im, boxes = sample()
        for md in (
            "Collect notes\n\nGenerate Markdown",
            "Generate Markdown\nCollect notes",
            "Collect notes\n↓\nGenerate Markdown",
            "Collect notes\n?\nGenerate Markdown",
            "Collect notes\nGenerate Markdown\nCollect notes",
            "Collect notes\nGenerate markdown",
            "Collect notes\nGenerate Markdown!",
            "    Collect notes\n    Generate Markdown",
            "```text\nCollect notes\nGenerate Markdown\n```",
        ):
            with self.subTest(md=md):
                self.assertEqual(restore_arrows(im, boxes, md), (md, 0))

    def test_inline_vertical_and_table_markers_are_preserved(self):
        for labels in (
            ("Collect notes ↓", "Generate Markdown"),
            ("Collect notes", "↑ Generate Markdown"),
            ("| Phase A |", "| Phase B |"),
            ("1200", "1400"),
        ):
            with self.subTest(labels=labels):
                im, boxes = sample(labels=labels)
                md = "\n".join(labels)
                self.assertEqual(restore_arrows(im, boxes, md), (md, 0))

    def test_ambiguous_coordinates_or_missing_text_ink(self):
        im, boxes = sample()
        md = "Collect notes\nGenerate Markdown"
        for items in (
            boxes + [boxes[0]],
            boxes + [dict(boxes[0], text="Adjacent column", x=0.1)],
            boxes + [dict(boxes[0], text="Intervening", y=100 / 280)],
            [dict(boxes[0], x=0.27), boxes[1]],
            [dict(boxes[0], x=-1), boxes[1]],
            [dict(boxes[0], y=None), boxes[1]],
            [dict(boxes[0], text=None), boxes[1]],
            [dict(boxes[0], y=float("nan")), boxes[1]],
        ):
            self.assertEqual(restore_arrows(im, items, md), (md, 0))
        ImageDraw.Draw(im).rectangle((0, 0, 439, 78), fill="white")
        self.assertEqual(restore_arrows(im, boxes, md), (md, 0))

    def test_no_interpolation_for_missing_arrow(self):
        labels = ("Prepare", "Read", "Store")
        im, boxes = sample(marks=("down", "none"), labels=labels)
        self.assertEqual(
            restore_arrows(im, boxes, "\n".join(labels)), ("Prepare\n↓\nRead\nStore", 1)
        )

    def test_only_structured_local_conversion_restores_arrows(self):
        im, boxes = sample()
        raw = "\n".join(b["text"] for b in boxes)

        def recognize(_cfg, _path, *, layout):
            layout.extend(boxes)
            return raw

        for mode, structured, expected in (
            ("auto", True, 1),
            ("offline", True, 1),
            ("faithful", True, 0),
            ("auto", False, 0),
        ):
            with (
                self.subTest(mode=mode, structure=structured),
                TemporaryDirectory() as tmp,
            ):
                path = Path(tmp) / "steps.png"
                im.save(path)
                out = Path(tmp) / "export" / "1"
                out.mkdir(parents=True)
                with patch("convert.recognize", side_effect=recognize):
                    convert(
                        path,
                        out,
                        {"name": path.name, "mode": mode, "structure": structured},
                    )
                md = (out / "document.md").read_text(encoding="utf-8")
                item = json.loads((out / "report.json").read_bytes())["images"][0]
                self.assertEqual(md.count("↓"), expected)
                self.assertEqual(item.get("restoredArrows", 0), expected)
                self.assertEqual(item["text"], raw)
                if expected:
                    self.assertEqual(item["originalReading"], raw)
