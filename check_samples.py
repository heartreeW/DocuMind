"""Run five batches of generated documents against an already running local server."""

import argparse
import io
import json
import os
import re
import tempfile
import zipfile
from datetime import date
from pathlib import Path

import httpx
import pymupdf as pdf
from openpyxl import Workbook
from pptx import Presentation

from sample_files import word_file
from test_pdf_layout import grid

LANGUAGES = (
    "旅行清单",
    "旅程表",
    "行程總覽",
    "Billets",
    "Reiseplan",
    "Città",
    "Schedule",
)


def cases(folder, kind, count):
    for i in range(count):
        title = f"{LANGUAGES[i % 7]} {i + 1:02d}"
        stem = folder / f"case-{i:02}"
        if kind == "docx":
            path = stem.with_suffix(".docx")
            word_file(path, title + " & Station")
            expected = [title, "Station"]
        elif kind == "pptx":
            path = stem.with_suffix(".pptx")
            deck = Presentation()
            slide = deck.slides.add_slide(deck.slide_layouts[0])
            slide.shapes.title.text = title
            slide.placeholders[1].text = f"Platform {20 + i}"
            deck.save(path)
            expected = [title, f"Platform {20 + i}"]
        elif kind == "xlsx":
            path = stem.with_suffix(".xlsx")
            book = Workbook()
            ws = book.active
            ws.append(["Name", "ID", "Amount", "Rate", "Date", "Comment"])
            ws.append([title, i + 1, 12000 + i, 0.0865, date(2026, 1, i + 1), "A|B"])
            for c, mask in zip(
                "BCDE", ["000000", "#,##0.00", "0.0%", "yyyy-mm-dd"], strict=True
            ):
                ws[c + "2"].number_format = mask
            book.save(path)
            expected = [
                f"| {title} | {i + 1:06} | {12000 + i:,.2f} | 8.7% | 2026-01-{i + 1:02} | A\\|B |"
            ]
        elif kind == "table":
            path = stem.with_suffix(".pdf")
            header = ("Code", "Product", "Count")
            row1 = (f"{i + 1:03}", "Travel", str(100 + i))
            row2 = (f"{i + 2:03}", "Books", str(200 + i))
            with pdf.open() as doc:
                grid(doc.new_page(width=600, height=800), [header, row1], 660 + i)
                grid(doc.new_page(width=600, height=800), [header, row2], 45 + i)
                doc.save(path)
            expected = ["| " + " | ".join(row1) + " |\n| " + " | ".join(row2) + " |"]
        else:
            # Same diagnostic text through 10 JPEGs and 10 raster PDFs.
            line = f"Review total {3520 + i}"
            with pdf.open() as doc:
                page = doc.new_page(width=600, height=250)
                page.insert_text((45, 125), line, fontsize=34 + i % 5)
                bitmap = page.get_pixmap(matrix=pdf.Matrix(2, 2)).tobytes(
                    "jpeg", jpg_quality=80 + i
                )
            if i < 10:
                path = stem.with_suffix(".jpg")
                path.write_bytes(bitmap)
            else:
                path = stem.with_suffix(".pdf")
                with pdf.open() as doc:
                    page = doc.new_page(width=600, height=250)
                    page.insert_image(page.rect, stream=bitmap)
                    doc.save(path)
            expected = [line]
        yield path, expected


def run_batch(client, kind, count=20):
    with tempfile.TemporaryDirectory() as folder:
        samples = list(cases(Path(folder), kind, count))
        files = [("files", (p.name, p.read_bytes())) for p, _ in samples]
        job = (
            client.post(
                "jobs", files=files, data={"config": json.dumps({"mode": "auto"})}
            )
            .raise_for_status()
            .json()
        )
    url = "jobs/" + job["id"]
    failures = []
    try:
        client.get(url).raise_for_status()
        payload = client.get(url + "/DocuMind.zip").raise_for_status().content
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            for n, (path, expected) in enumerate(samples, 1):
                try:
                    info = json.loads(archive.read(f"{n}/report.json"))
                    md = archive.read(f"{n}/document.md").decode().replace("\r\n", "\n")
                    assert info["file"] == path.name and not info["warnings"], info
                    assert all(s in md for s in expected), md[:300]
                    for asset in re.findall(r"\]\((assets/[^)]+)\)", md):
                        assert archive.read(f"{n}/{asset}"), asset
                    if kind == "table":
                        assert md.count("| Code |") == 1
                    if kind == "ocr":
                        assert info["images"][0]["engine"] == "local"
                except (AssertionError, KeyError) as err:
                    failures.append((kind, path.name, str(err)[:320]))
    finally:
        client.delete(url).raise_for_status()
    print(f"{kind}: {len(samples) - len(failures)}/{len(samples)}", flush=True)
    return failures


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--installed",
        action="store_true",
        help="Check one Office and native PDF sample per format after packaged OCR checks.",
    )
    installed = parser.parse_args().installed
    port = int(os.environ.get("DOCUMIND_PORT", "8765"))
    with httpx.Client(
        base_url=f"http://127.0.0.1:{port}/api/",
        headers={"x-documind": "1"},
        timeout=360,
        trust_env=False,
    ) as client:
        failures = []
        for kind in ("xlsx", "table", "ocr", "docx", "pptx"):
            if not installed or kind != "ocr":
                failures.extend(run_batch(client, kind, 1 if installed else 20))
    if failures:
        for failure in failures:
            print(failure)
        raise SystemExit(1)
