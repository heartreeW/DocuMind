"""Synthetic scanned grids for the real local OCR and Markdown path.

Run with the project Python and a compiled vision helper on macOS, or with
RapidOCR on Windows. Use --port to exercise an already running DocuMind.
Only generated images are submitted, and conversion mode is always local.
"""

import argparse
import io
import json
import re
import sys
import tempfile
import zipfile
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import pymupdf as pdf


@dataclass(frozen=True)
class Sample:
    name: str
    rows: tuple
    bitmap: bytes
    above: str = ""
    below: str = ""
    table: bool = True
    scanned_pdf: bool = False

    @property
    def filename(self):
        suffix = ".jpg" if self.bitmap.startswith(b"\xff\xd8") else ".png"
        return self.name + (".pdf" if self.scanned_pdf else suffix)

    @property
    def payload(self):
        if not self.scanned_pdf:
            return self.bitmap
        with pdf.open() as doc:
            pixmap = pdf.Pixmap(self.bitmap)
            page = doc.new_page(width=pixmap.width / 2, height=pixmap.height / 2)
            page.insert_image(page.rect, stream=self.bitmap)
            return doc.tobytes(no_new_id=True, deflate=True)


ENGLISH = (
    ("Product", "Units", "Amount"),
    ("Notebook", "24", "125.00"),
    ("Pencil", "18", "68.25"),
    ("Marker", "30", "98.10"),
)
CHINESE = (
    ("品名", "数量", "金额"),
    ("笔记本", "32", "820.00"),
    ("铅笔", "16", "54.20"),
    ("文件夹", "45", "162.50"),
)
FINANCE = (
    ("Region", "Budget", "Change", "Rate"),
    ("East", "1,250.00", "+12.50", "8.6%"),
    ("West", "2,040.75", "-25.00", "9.2%"),
    ("South", "1,685.50", "+20.25", "6.4%"),
    ("North", "3,800.00", "-18.75", "7.5%"),
)


def make_sample(
    name,
    rows=ENGLISH,
    *,
    above="",
    below="",
    rules="grid",
    jpeg=None,
    scanned_pdf=False,
    scale=2,
    stroke=1.5,
    dark_header=False,
):
    """Draw vector primitives, then discard every text object by rasterizing."""
    width, height = 170, 52
    x0, y0 = 48, 115 if above else 48
    right = x0 + width * len(rows[0])
    bottom = y0 + height * len(rows)
    with pdf.open() as doc:
        page = doc.new_page(width=right + x0, height=bottom + (110 if below else 48))

        def draw(x, y, text, inverted=False):
            if not text:
                return
            font = "helv" if text.isascii() else "china-s"
            page.insert_text(
                (x, y),
                text,
                fontname=font,
                fontsize=19,
                color=(1, 1, 1) if inverted else (0, 0, 0),
            )

        draw(x0, 56, above)
        draw(x0, bottom + 65, below)
        if rules in {"grid", "lines", "partial"}:
            for row in range(len(rows) + 1):
                y = y0 + height * row
                page.draw_line((x0, y), (right, y), width=stroke)
        if rules in {"grid", "partial"}:
            for col in range(len(rows[0]) + 1):
                x = x0 + width * col
                # A missing divider in one body row could be a merged cell.
                # This is a negative for a simple rectangular-grid detector.
                if rules == "partial" and col == 1:
                    page.draw_line((x, y0), (x, y0 + height), width=stroke)
                    page.draw_line((x, y0 + 2 * height), (x, bottom), width=stroke)
                else:
                    page.draw_line((x, y0), (x, bottom), width=stroke)
        elif rules == "box":
            page.draw_rect((x0, y0, right, bottom), width=stroke)
        elif rules not in {"lines", "none"}:
            raise ValueError(rules)
        if dark_header:
            page.draw_rect((x0, y0, right, y0 + height), fill=(0.1, 0.1, 0.1), width=0)
        for ri, row in enumerate(rows):
            if len(row) != len(rows[0]):
                raise ValueError("Nonrectangular sample")
            for ci, value in enumerate(row):
                draw(
                    x0 + ci * width + 14,
                    y0 + ri * height + 33,
                    value,
                    dark_header and ri == 0,
                )
        pixmap = page.get_pixmap(matrix=pdf.Matrix(scale, scale), alpha=False)
        bitmap = (
            pixmap.tobytes("jpeg", jpg_quality=jpeg) if jpeg else pixmap.tobytes("png")
        )
    return Sample(name, rows, bitmap, above, below, rules == "grid", scanned_pdf)


def samples():
    """Yield all generated positive and negative samples, without filesystem I/O."""
    yield make_sample("english")
    yield make_sample(
        "blank-cell", ENGLISH[:2] + (("Pencil", "", "68.25"),) + ENGLISH[3:]
    )
    yield make_sample("chinese", CHINESE)
    yield make_sample("amounts", FINANCE)
    yield make_sample("jpeg", ENGLISH, jpeg=48, stroke=1.0)
    yield make_sample("dark-header", dark_header=True)
    yield make_sample("thin-lines", scale=1.5, stroke=0.8)
    yield make_sample(
        "body-pdf",
        above="Monthly sales report",
        below="Prices include delivery",
        scanned_pdf=True,
    )
    yield make_sample(
        "chinese-pdf",
        CHINESE,
        above="季度采购明细",
        below="以上金额包含运费",
        jpeg=73,
        scanned_pdf=True,
    )
    yield make_sample("plain-columns", rules="none")
    yield make_sample("row-rules", rules="lines")
    yield make_sample("boxed-text", CHINESE, rules="box")
    yield make_sample("partial-divider", FINANCE, rules="partial")


def cases(folder):
    """Materialize the synthetic uploads under the supplied test directory."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for sample in samples():
        path = folder / sample.filename
        path.write_bytes(sample.payload)
        yield path, sample


_CONFIG = {
    "mode": "auto",
    "structure": True,
    "labelLanguage": "en",
    "includeImages": True,
    "ocrLabel": False,
}


def convert_local(sample):
    """Use a fresh worker, including the real bundled OCR subprocess or RapidOCR."""
    import subprocess

    with tempfile.TemporaryDirectory(prefix="documind-scan-") as tmp:
        root = Path(tmp)
        src = root / sample.filename
        src.write_bytes(sample.payload)
        out = root / "export" / "1"
        out.mkdir(parents=True)
        result = subprocess.run(
            [
                sys.executable,
                str(Path(__file__).with_name("convert.py")),
                str(src),
                str(out),
            ],
            input=json.dumps(dict(_CONFIG, name=src.name)).encode(),
            capture_output=True,
            timeout=125,
            check=False,
        )
        if result.returncode:
            diagnostic = result.stderr.decode("utf-8", "replace").strip().splitlines()
            message = diagnostic[-1] if diagnostic else "No diagnostic from worker"
            raise RuntimeError(f"worker exited {result.returncode}: {message[:220]}")
        return (out / "document.md").read_text(encoding="utf-8"), json.loads(
            (out / "report.json").read_bytes()
        )


def convert_server(sample, port):
    """Talk only to the requested loopback server. Clean up only our own job."""
    import httpx

    with httpx.Client(
        base_url=f"http://127.0.0.1:{port}/api/",
        trust_env=False,
        headers={"X-DocuMind": "1"},
        timeout=160,
    ) as client:
        job = (
            client.post(
                "jobs",
                files={"files": (sample.filename, sample.payload)},
                data={"config": json.dumps(_CONFIG)},
            )
            .raise_for_status()
            .json()
        )
        if not re.fullmatch(r"[a-f0-9]{32}", job["id"]):
            raise ValueError("Unexpected local job ID")
        url = "jobs/" + job["id"]
        try:
            client.get(url).raise_for_status()
            data = client.get(url + "/DocuMind.zip").raise_for_status().content
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                report = json.loads(archive.read("1/report.json"))
                if "1/document.md" not in archive.namelist():
                    raise ValueError(f"missing document.md ({report.get('status')})")
                return archive.read("1/document.md").decode(), report
        finally:
            client.delete(url).raise_for_status()


def _row(line):
    line = line.strip()
    if not line.startswith("|") or not line.endswith("|"):
        return None
    return tuple(
        value.strip().replace(r"\|", "|")
        for value in re.split(r"(?<!\\)\|", line[1:-1])
    )


def _grid(lines):
    parsed = [_row(line) for line in lines]
    dividers = [
        i
        for i, row in enumerate(parsed)
        if i
        and parsed[i - 1]
        and row
        and len(row) == len(parsed[i - 1])
        and all(re.fullmatch(r":?-{3,}:?", cell) for cell in row)
    ]
    if not dividers:
        return [], lines, [], 0
    start = dividers[0] - 1
    end = start + 2
    while end < len(lines) and parsed[end]:
        end += 1
    return (
        [parsed[start], *parsed[start + 2 : end]],
        lines[:start],
        lines[end:],
        len(dividers),
    )


def _tokens(text):
    # Compare OCR in any reading order. Preserve every sign, grouping mark,
    # decimal separator, leading zero, percent and repeated value.
    return Counter(re.findall(r"[A-Za-z]+|[+-]?\d[\d,]*(?:\.\d+)?%?|[^\s]", text))


def _changes(expected, received):
    result = []
    for name, delta in (
        ("missing", expected - received),
        ("extra", received - expected),
    ):
        if delta:
            result.append(name + " " + repr(list(delta.elements())[:8]))
    return result


def evaluate(sample, markdown, report):
    """Attribute transcription and serialization failures independently."""
    readings = [
        item for item in report.get("images", []) if item.get("engine") == "local"
    ]
    raw = "\n".join(item.get("text", "") for item in readings)
    if not raw.strip():
        warnings = report.get("warnings", [])
        raise ValueError(f"no local OCR text; check vision / RapidOCR. {warnings[:2]}")
    expected = "\n".join(
        [sample.above, *(" ".join(row) for row in sample.rows), sample.below]
    )
    first = "\n".join(
        item.get("originalReading", item.get("text", "")) for item in readings
    )
    first_ocr = _changes(_tokens(expected), _tokens(first))
    ocr = _changes(_tokens(expected), _tokens(raw))
    lines = [
        line
        for line in markdown.splitlines()
        if not re.fullmatch(r"!\[.*\]\(assets/[^)]+\)", line.strip())
    ]
    if sample.scanned_pdf:
        lines = [line for line in lines if line.strip() != "## Page 1"]
    rows, before, after, count = _grid(lines)
    rendered = "\n".join([*before, *(" ".join(row) for row in rows), *after])
    preserved = _changes(_tokens(raw), _tokens(rendered))
    if not rows and not preserved and raw.split() != rendered.split():
        preserved.append("plain OCR text reordered outside a table")
    layout = []
    cells = []
    target = sum(map(len, sample.rows)) if sample.table else 0
    correct = 0
    if count != int(sample.table):
        layout.append(f"expected {int(sample.table)} Markdown table(s), found {count}")
    if rows and sample.table:
        wanted = [len(row) for row in sample.rows]
        widths = [len(row) for row in rows]
        if widths != wanted:
            layout.append(f"columns by row: expected {wanted}, got {widths}")
        positions = {
            v: (r, c) for r, row in enumerate(rows) for c, v in enumerate(row) if v
        }
        for r, expected_row in enumerate(sample.rows):
            for c, expected_cell in enumerate(expected_row):
                actual = rows[r][c] if r < len(rows) and c < len(rows[r]) else None
                if actual == expected_cell:
                    correct += 1
                    continue
                location = f"R{r + 1}C{c + 1}"
                cells.append(f"{location}: {expected_cell!r} -> {actual!r}")
                if not expected_cell or actual == "":
                    layout.append(f"{location}: shifted or lost blank")
                elif expected_cell in positions:
                    rr, cc = positions[expected_cell]
                    layout.append(
                        f"{location}: {expected_cell!r} moved to R{rr + 1}C{cc + 1}"
                    )
        for label, expected_line, section in (
            ("above", sample.above, before),
            ("below", sample.below, after),
        ):
            if (
                expected_line
                and expected_line in raw
                and expected_line not in "\n".join(section)
            ):
                layout.append(f"expected {label} table: {expected_line!r}")
        if not ocr and cells and not layout:
            layout.append("OCR values present, but not in the expected cells")
    return {
        "name": sample.name,
        "first_ocr": first_ocr,
        "reread": sum(item.get("table", {}).get("reread", 0) for item in readings),
        "layout": layout,
        "ocr": ocr,
        "preservation": preserved,
        "cells": cells,
        "correct": correct,
        "total": target,
    }


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--port",
        type=int,
        help="Test an existing localhost service instead of the source worker.",
    )
    parser.add_argument(
        "--case",
        action="append",
        dest="only",
        help="Run one named sample (repeatable).",
    )
    parser.add_argument(
        "--layout-only",
        action="store_true",
        help="Report OCR differences without failing on them.",
    )
    parser.add_argument(
        "--json", action="store_true", help="Write machine-readable results to stdout."
    )
    args = parser.parse_args()
    if args.port is not None and not 1 <= args.port <= 65535:
        parser.error("Port must be between 1 and 65535")
    suite = {s.name: s for s in samples()}
    if args.only and set(args.only) - suite.keys():
        parser.error("Available cases: " + ", ".join(suite))
    selected = [s for s in suite.values() if not args.only or s.name in args.only]
    results = []
    failed = False
    for sample in selected:
        try:
            md, info = (
                convert_server(sample, args.port)
                if args.port
                else convert_local(sample)
            )
            result = evaluate(sample, md, info)
            if (
                result["layout"]
                or result["preservation"]
                or (not args.layout_only and (result["ocr"] or result["cells"]))
            ):
                failed = True
        except Exception as error:  # noqa: BLE001 - exercise the rest of the generated corpus
            result = {
                "name": sample.name,
                "error": f"{type(error).__name__}: {str(error)[:320]}",
            }
            failed = True
        results.append(result)
        if args.json:
            continue
        if "error" in result:
            print(sample.name, "ERROR", result["error"], flush=True)
            continue
        checks = " ".join(
            f"{k}={'FAIL' if result[k] else 'ok'}"
            for k in ("layout", "ocr", "preservation")
        )
        print(
            f"{sample.name}: {checks} cells={result['correct']}/{result['total']}"
            if sample.table
            else f"{sample.name}: {checks} (negative)",
            flush=True,
        )
        if result["reread"] or result["first_ocr"] != result["ocr"]:
            initial = "; ".join(result["first_ocr"]) or "ok"
            print(
                f"  initial OCR: {initial}; cells reread={result['reread']}", flush=True
            )
        for key in ("layout", "ocr", "preservation", "cells"):
            if result[key]:
                print("  " + key + ": " + "; ".join(result[key][:5]), flush=True)
    complete = [r for r in results if "error" not in r]
    summary = {
        k: sum(not r[k] for r in complete)
        for k in ("first_ocr", "layout", "ocr", "preservation")
    }
    summary.update(
        samples=len(selected),
        reread=sum(r["reread"] for r in complete),
        errors=len(selected) - len(complete),
        correct=sum(r["correct"] for r in complete),
        total=sum(sum(map(len, s.rows)) for s in selected if s.table),
    )
    if args.json:
        print(json.dumps({"summary": summary, "results": results}, ensure_ascii=False))
    else:
        print(
            f"Summary ({len(selected)} samples): "
            + ", ".join(
                f"{k}={summary[k]}/{len(selected)}"
                for k in ("first_ocr", "layout", "ocr", "preservation")
            )
            + f", cells={summary['correct']}/{summary['total']}, reread={summary['reread']}, errors={summary['errors']}"
        )
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
