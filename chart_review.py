"""Read real chart labels. Suggestions never depend on bar height or axis step."""

import io
import re

from PIL import Image, ImageOps

from provider import windows_ocr
from scan_charts import chart_regions

NUMBER = re.compile(r"[+−-]?[0-9]{1,9}(?:[.,][0-9]{1,6})?%?")


def number_reading(fragment):
    """Require the same high-confidence text at two scales, including signs."""
    if fragment.width * fragment.height > 20000:
        return ""
    image = fragment.convert("L")
    answers = []
    for factor in (4, 6):
        frame = image.resize(
            (image.width * factor, image.height * factor), Image.Resampling.LANCZOS
        )
        if factor == 6:
            frame = ImageOps.expand(
                frame, border=max(1, round(frame.height * 0.04)), fill=255
            )
        buf = io.BytesIO()
        frame.convert("RGB").save(buf, format="PNG")
        predictions, _ = windows_ocr()(buf.getvalue(), use_det=False, use_cls=False)
        if not predictions or len(predictions) != 1:
            return ""
        word, score = predictions[0]
        if not score >= 0.94 or not NUMBER.fullmatch(word):
            return ""
        answers.append(word)
    return answers[0] if answers[0] == answers[1] else ""


def proposal(labels, markdown):
    """A user can approve one isolated, exact block. No global replacements."""
    old = sorted((x for x in labels if x["text"]), key=lambda x: x["index"])
    if (
        len(old) < 3
        or len({v["index"] for v in old}) != len(old)
        or not any(x["kind"] == "bar" for x in old)
    ):
        return None
    if any(
        not NUMBER.fullmatch(x["candidate"])
        or x["text"]
        not in ("", x["candidate"], "|" + x["candidate"], x["candidate"] + "|")
        for x in labels
    ):
        return None
    if all(x["text"] == x["candidate"] for x in labels):
        return None
    before = "  \n".join(x["text"] for x in old)
    if (
        len(
            re.findall(
                r"^(?=" + re.escape(before) + r" {0,2}$)", markdown, re.MULTILINE
            )
        )
        != 1
    ):
        return None
    groups = [
        "  \n".join(x["candidate"] for x in labels if x["kind"] == kind)
        for kind in ("axis", "bar")
    ]
    return {"original": before, "replacement": "\n\n".join(groups)}


def inspect_chart(image, boxes, markdown, read):
    labels = chart_regions(image, boxes)
    if not 4 <= len(labels) <= 24 or not any(
        label["kind"] == "bar" for label in labels
    ):
        return None
    for label in labels:
        fragment = image.crop(label["bounds"])
        label["candidate"] = read(fragment)
    patch = proposal(labels, markdown)
    xs, ys, rights, bottoms = zip(*(label["bounds"] for label in labels), strict=True)
    margin = max(b - t for b, t in zip(bottoms, ys, strict=True)) * 2
    x = max(0, min(xs) - margin)
    y = max(0, min(ys) - margin)
    w = min(image.width, max(rights) + margin * 3) - x
    h = min(image.height, max(bottoms) + margin * 2) - y
    return {
        "region": [x / image.width, y / image.height, w / image.width, w / h],
        "labels": [
            {"kind": v["kind"], "text": v["text"], "candidate": v["candidate"]}
            for v in labels
        ],
        "proposal": patch,
    }
