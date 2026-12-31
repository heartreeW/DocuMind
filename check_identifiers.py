"""Reproduce synthetic RapidOCR identifier cases offline on macOS or Windows.

Run `python check_identifiers.py --json > run.json` and later compare with
`python check_identifiers.py --baseline run.json`. Uses rapidocr_onnxruntime
1.4.4 directly on both platforms. No local server or private sample files.
Use --stress on both runs for 288 clean and compressed identifier samples.

Precision counts highlighted spans or suggested edits, including warnings on
correctly read mixed IDs. Recall counts misread lines. A correct suggestion
must repair the entire line at the actual UTF-16 offset. No edits are applied.
"""

import argparse
import io
import json
import sys
from importlib.metadata import version
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf as pdf
from PIL import Image, ImageFilter

from fidelity import OcrMarks, review_fragments
from ocr_geometry import flag_digit_shapes, focus_checks
from provider import rapid_text
from spacing_review import flag_spacing

# Include intentionally mixed identifiers. Replacing every zero or lowercase L
# would improve some lines at the expense of damaging valid codes.
CODES = (
    "Report101",
    "Order101",
    "Code101",
    "DataCenter101",
    "Ledger101",
    "DataCenterl01",
    "Reportl01",
    "CodeI01",
    "Orderl01",
    "LedgerI01",
    "Room302",
    "Ro0m302",
    "Meeting room 301",
    "Meeting ro0m 301",
    "B001",
    "A012",
    "Product10101",
    "Flight808",
    "AC1101",
    "Serial5808",
    "Invoicel01",
    "Ticketl011",
    "Ticket1011",
    "Invoice101",
    "Room101",
    "DataLine101",
    "Book410",
    "Bo0k410",
    "Room303",
    "NoteI01",
)


def cases():
    for font in ("cour", "helv", "tiro"):
        for size in (22, 34):
            for source in CODES:
                yield font, size, source


def stress_cases():
    labels = (
        "Floor205",
        "Flo0r205",
        "Store101",
        "Storel01",
        "Proof203",
        "Pro0f203",
        "Shelf101",
        "Shelfl01",
        "Office 401",
        "Section5108",
        "B0047",
        "1008.50",
    )
    for effect in ("plain", "blur"):
        for font in ("cour", "helv", "tiro", "hebo", "coit", "tibi"):
            for size in (18, 27):
                for source in labels:
                    yield font, size, source, effect


def render(font, size, source):
    """Match the build 25 experiment: a 2x PDF render, JPEG 88, then PNG."""
    with pdf.open() as doc:
        page = doc.new_page(width=650, height=150)
        page.insert_text((30, 90), source, fontname=font, fontsize=size)
        jpeg = page.get_pixmap(matrix=pdf.Matrix(2, 2)).tobytes("jpeg", jpg_quality=88)
        chars = [
            char
            for block in page.get_text("rawdict")["blocks"]
            for line in block["lines"]
            for span in line["spans"]
            for char in span["chars"]
        ]
        if "".join(c["c"] for c in chars) != source:
            raise ValueError(f"Incomplete source rendering: {source!r}")
        edges = [round(2 * c["bbox"][0]) for c in chars] + [
            round(2 * chars[-1]["bbox"][2])
        ]
    with Image.open(io.BytesIO(jpeg)) as im:
        return im.convert("RGB"), edges


def located(check, image, edges, start, end):
    """Require the actual printed span in both the read crop and the UI preview."""
    if not 0 <= start < end < len(edges):
        return False
    rect, region = check.get("rect"), check.get("region")
    if not rect or not region or len(rect) != 4 or len(region) != 4:
        return False
    width, height = image.size
    ink = (
        image.crop((edges[start], 0, edges[end], height))
        .convert("L")
        .point([255] * 165 + [0] * 91)
    )
    count = ink.histogram()[255]
    if not count:
        return False
    x, y, w, aspect = region
    if not aspect > 0:
        return False
    for left, top, right, bottom in (
        rect,
        (x, y, x + w, y + w * width / aspect / height),
    ):
        if not (0 <= left < right <= 1.000001 and 0 <= top < bottom <= 1.000001):
            return False
        # A whole-image fallback would contain every glyph but locate nothing.
        if bottom - top >= 0.8:
            return False
        l = max(0, round(left * width) - edges[start])
        r = min(ink.width, round(right * width) - edges[start])
        if (
            l >= r
            or ink.crop(
                (l, round(top * height), r, round(bottom * height))
            ).histogram()[255]
            < count * 0.95
        ):
            return False
    return True


def evaluate(source, reading, checks, image, edges):
    """Score each marked occurrence exactly where the editor would patch it."""
    raw = reading.encode("utf-16-le")
    found = []
    for check in checks:
        token = check["text"].encode("utf-16-le")
        for offset in check.get("offsets") or [None]:
            at = 2 * offset if type(offset) is int and offset >= 0 else -1
            valid = at >= 0 and bool(token) and raw.startswith(token, at)
            item = {
                "text": check["text"],
                "offset": offset,
                "anchored": valid,
                "located": False,
                "target": False,
            }
            if valid:
                left = raw[:at].decode("utf-16-le")
                right = raw[at + len(token) :].decode("utf-16-le")
                start, end = len(left), len(source) - len(right)
                spans = (
                    source.startswith(left) and source.endswith(right) and start < end
                )
                item["target"] = spans and source != reading
                item["located"] = spans and located(check, image, edges, start, end)
            if check.get("suggestion"):
                after = left + check["suggestion"] + right if valid else None
                item.update(
                    suggestion=check["suggestion"],
                    after=after,
                    correct=source != reading and after == source,
                    evidence=check.get("evidence", ""),
                )
            found.append(item)
    return found


def run_case(path, font, size, source, effect="plain"):
    image, edges = render(font, size, source)
    if effect == "blur":
        buf = io.BytesIO()
        image.filter(ImageFilter.GaussianBlur(1.05)).save(buf, "JPEG", quality=55)
        with Image.open(buf) as compressed:
            image = compressed.convert("RGB")
    image.save(path, "PNG")
    boxes = []
    reading = rapid_text(path, layout=boxes)
    checks = review_fragments(reading, boxes)
    flag_digit_shapes(image, boxes, reading, checks)
    flag_spacing(image, boxes, reading, checks)
    focus_checks(checks, boxes, image.size)
    marks = OcrMarks()
    if marks.resolve(marks.mark(reading, checks)) != reading:
        raise ValueError("Review changed the OCR transcription")
    return {
        "effect": effect,
        "font": font,
        "size": size,
        "source": source,
        "reading": reading,
        "findings": evaluate(source, reading, checks, image, edges),
    }


def run(stress=False):
    with TemporaryDirectory(prefix="documind-identifiers-") as folder:
        path = Path(folder) / "line.png"
        corpus = stress_cases() if stress else cases()
        return [run_case(path, *case) for case in corpus]


def _rate(numerator, denominator):
    return {
        "hits": numerator,
        "total": denominator,
        "fraction": numerator / denominator if denominator else None,
    }


def summarize(rows):
    errors = [r for r in rows if r["source"] != r["reading"]]
    warnings = [f for row in rows for f in row["findings"]]
    hints = [f for f in warnings if "suggestion" in f]
    positioned = [f for f in warnings if f["located"]]
    missed = [r for r in errors if not any(f["target"] for f in r["findings"])]
    highlighted = sum(
        any(f["target"] and f["located"] for f in r["findings"]) for r in errors
    )
    repaired = sum(any(f.get("correct") for f in r["findings"]) for r in errors)
    wrong = []
    misplaced = []
    for row in rows:
        for f in row["findings"]:
            item = {**{k: v for k, v in row.items() if k != "findings"}, **f}
            if f.get("correct") is False:
                wrong.append(item)
            if not f["located"]:
                misplaced.append(item)
    metrics = {
        "raw_accuracy": _rate(len(rows) - len(errors), len(rows)),
        "geometry_coverage": _rate(len(positioned), len(warnings)),
        "highlight_precision": _rate(
            sum(f["target"] for f in positioned), len(positioned)
        ),
        "highlight_recall": _rate(highlighted, len(errors)),
        "candidate_precision": _rate(sum(f["correct"] for f in hints), len(hints)),
        "candidate_recall": _rate(repaired, len(errors)),
        "correct_lines_flagged": sum(
            r["source"] == r["reading"] and bool(r["findings"]) for r in rows
        ),
        "wrong_candidates": len(wrong),
        "missed": len(missed),
        "misplaced": len(misplaced),
    }
    return {
        "metrics": metrics,
        "wrong_candidates": wrong,
        "missed": missed,
        "misplaced": misplaced,
        "rows": rows,
    }


def baseline(path, stress=False):
    previous = json.loads(path.read_bytes())
    rows = previous["rows"]
    expected = stress_cases() if stress else ((*case, "plain") for case in cases())
    actual = (
        (r["font"], r["size"], r["source"], r.get("effect", "plain")) for r in rows
    )
    if sorted(actual) != sorted(expected):
        raise ValueError("Baseline must contain the same cases and effects")
    return summarize(rows)["metrics"]


def _format(metric):
    if isinstance(metric, int):
        return str(metric)
    if metric["total"] == 0:
        return "n/a (0/0)"
    return f"{metric['fraction']:.2%} ({metric['hits']}/{metric['total']})"


def display(report):
    print("RapidOCR", report["rapidocr"], "on", report["platform"])
    previous = report.get("baseline")
    for key, metric in report["metrics"].items():
        prior = _format(previous[key]) + " -> " if previous else ""
        print(f"{key:24} {prior}{_format(metric)}")
    for category in ("wrong_candidates", "missed", "misplaced"):
        print(category, len(report[category]))
        for row in report[category]:
            info = f"{row['font']} {row['size']} expected {row['source']!r}, read {row['reading']!r}"
            if category == "wrong_candidates":
                info += f"; candidate {row['suggestion']!r} at {row['offset']}, result {row['after']!r}"
            print("  " + info)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--json",
        action="store_true",
        help="Print all case records and metrics as JSON.",
    )
    parser.add_argument(
        "--stress",
        action="store_true",
        help="Use the 288-case stress set instead of the standard 180 cases.",
    )
    parser.add_argument(
        "--baseline",
        type=Path,
        help="Compare with an earlier --json report for the same cases.",
    )
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    try:
        prior = baseline(args.baseline, args.stress) if args.baseline else None
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(f"Invalid baseline. Use a report from --json. {exc}")
    report = summarize(run(args.stress))
    report.update(
        rapidocr=version("rapidocr_onnxruntime"), platform=sys.platform, baseline=prior
    )
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False))
    else:
        display(report)
    return int(any(report[key] for key in ("wrong_candidates", "missed", "misplaced")))


if __name__ == "__main__":
    raise SystemExit(main())
