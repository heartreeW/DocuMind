"""Replay recorded transcriptions against locally rendered pixels, without OCR.

Run python check_replay.py [--json]. These are review checks, not OCR accuracy
measurements. The installed builds logged readings but not engine boxes. Use a
padded ink box in place of the original layout and no alternate engine evidence.
See packaging-app/english_samples.py for the live end-to-end checks.
"""

import argparse
import io
import json
from dataclasses import asdict, dataclass

from PIL import Image, ImageFilter

from check_identifiers import evaluate, render
from fidelity import OcrMarks, review_fragments
from ocr_geometry import flag_digit_shapes, focus_checks
from spacing_review import flag_spacing

# Pinned synthetic readings from build 32. No release archive is needed in CI.
RUN = "https://github.com/heartreeW/DocuMind/actions/runs/52986914932"


@dataclass(frozen=True)
class Case:
    group: str
    font: str
    size: int
    source: str
    reading: str
    blur: bool = False
    # None for unmeasured cases, e.g. note OCR logs which only contain text.
    previously_flagged: bool | None = None


def recorded():
    # Keep matching failures on different platforms as separate observations.
    yield Case("mac", "tibi", 27, "Shelfl01", "Shelf101", True, False)
    for platform in ("mac", "win"):
        yield Case(platform, "tibi", 27, "Shelflo1", "Shelflol", True, False)
    yield Case("mac", "cour", 34, "DataCenterl01", "DataCenter101", False, True)
    yield Case("mac", "cour", 34, "Booking number 0042", "Booking number\n0042")
    for font in ("cour", "helv", "tiro", "hebo", "coit"):
        reading = "office401" if font == "cour" else "Office401"
        yield Case("win", font, 18, "Office 401", reading, True, True)
    yield Case("win", "cour", 27, "Proof203", "Pr00f203", False, True)
    yield Case("win", "tibi", 27, "Shelfl01", "Shelflo1", True, True)
    for size in (22, 34):
        for font in ("helv", "tiro", "cour"):
            yield Case("win", font, size, "Room302", "Ro0m302")
        yield Case("win", "cour", size, "DataCenter101", "DataCenterl01")
    yield Case("win", "tiro", 34, "Meeting room 301", "Meeting ro0m 301")


def corpus():
    # Pair each misread with its correctly transcribed source AND with the
    # printed lookalike. Both can be valid identifiers. Deduplicate controls.
    controls = {}
    for case in recorded():
        yield case
        for text in (case.source, case.reading):
            if "\n" not in text:
                item = Case("paired", case.font, case.size, text, text, case.blur)
                controls[item] = None
    yield from controls
    for font in ("tibi", "helv", "cour"):
        for size, blur in ((22, False), (27, True)):
            for label in ("Label", "Panel", "Trial"):
                yield Case("variant", font, size, label + "o1", label + "ol", blur)
                yield Case("variant", font, size, label + "l01", label + "101", blur)
            for word in (
                "School",
                "Control",
                "Alcohol",
                "Install",
                "Parallel",
                "Local",
            ):
                yield Case("words", font, size, word, word, blur)


def replay(case):
    image, edges = render(case.font, case.size, case.source)
    if case.blur:
        buf = io.BytesIO()
        image.filter(ImageFilter.GaussianBlur(1.05)).save(buf, "JPEG", quality=55)
        with Image.open(buf) as compressed:
            image = compressed.convert("RGB")
    l, t, r, b = image.convert("L").point([255] * 150 + [0] * 106).getbbox()
    bounds = [
        (l - 5) / image.width,
        (t - 4) / image.height,
        (r + 5) / image.width,
        (b + 4) / image.height,
    ]
    reading = case.reading
    layout = [{"text": reading, "bounds": bounds}]
    checks = review_fragments(reading, layout)
    flag_digit_shapes(image, layout, reading, checks)
    flag_spacing(image, layout, reading, checks)
    focus_checks(checks, layout, image.size)
    # Native text containing the same token must not receive the OCR anchor.
    prefix = "📄 " + reading + "\n\n"
    marks = OcrMarks()
    if (
        marks.resolve(prefix + marks.mark(reading, checks)) != prefix + reading
        or layout[0]["text"] != reading
    ):
        raise ValueError("Review changed the transcription")
    units = len(prefix.encode("utf-16-le")) // 2
    for check in checks:
        check["offsets"] = [i - units for i in check.get("offsets", [])]
    findings = evaluate(case.source, reading, checks, image, edges)
    return {
        **asdict(case),
        "reasons": [c["reason"] for c in checks],
        "findings": findings,
        "located_error": any(f["located"] and f["target"] for f in findings),
    }


def report(cases):
    rows = [replay(c) for c in cases]
    summary = {}
    for group in dict.fromkeys(row["group"] for row in rows):
        batch = [r for r in rows if r["group"] == group]
        errors = [r for r in batch if r["reading"] != r["source"]]
        summary[group] = {
            "errors": len(errors),
            "located": sum(r["located_error"] for r in errors),
            "previously_missed": sum(r["previously_flagged"] is False for r in errors),
            "recovered": sum(
                r["previously_flagged"] is False and r["located_error"] for r in errors
            ),
            "controls": len(batch) - len(errors),
            "extra": sum(
                r["reading"] == r["source"] and bool(r["findings"]) for r in batch
            ),
        }
    return {
        "mode": "Offline review replay with reconstructed boxes; no OCR engine",
        "recording": RUN,
        "summary": summary,
        "wrong_suggestions": sum(
            f.get("correct") is False for row in rows for f in row["findings"]
        ),
        "misplaced": sum(not f["located"] for row in rows for f in row["findings"]),
        "rows": rows,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    result = report(corpus())
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        print(result["mode"])
        for key, value in result["summary"].items():
            print(key, value)
        for row in result["rows"]:
            if row["group"] in ("win", "mac") and not row["located_error"]:
                print(
                    "Unresolved",
                    row["group"],
                    repr(row["source"]),
                    repr(row["reading"]),
                )
        print("Wrong suggestions", result["wrong_suggestions"])
        print("Misplaced", result["misplaced"])
    missed = any(
        row["previously_flagged"] is not None and not row["located_error"]
        for row in result["rows"]
    )
    return int(bool(result["wrong_suggestions"] or result["misplaced"] or missed))


if __name__ == "__main__":
    raise SystemExit(main())
