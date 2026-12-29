"""Compare exact OCR lines on generated English samples in an installed app."""

import json

import pymupdf

CASES = [
    "Payment received 1412",
    "Item count 2178",
    "Order total 1250",
    "Meeting room 301",
    "Last updated today",
    "Receipt number 5312",
    "New York City",
    "Booking number 0042",
    "Project Gutenberg",
    "Customer support",
    "Track package 2030",
    "Note number 2384",
    "DocuMind",
    "DataCenter101",
    "Plan2026",
    "Room302",
    "V2026",
    "00123456",
    "12.50%",
    "AB-00123",
    "Budget 8.6%",
    "Number 0123",
    "Route 12A",
    "Part 44B",
]


def check_english(client):
    matched = 0
    for font in ("helv", "tiro", "cour"):
        for size in (22, 34):
            for label in CASES:
                with pymupdf.open() as doc:
                    page = doc.new_page(width=650, height=150)
                    assert (
                        page.insert_text((30, 90), label, fontname=font, fontsize=size)
                        == 1
                    )
                    jpeg = page.get_pixmap(matrix=pymupdf.Matrix(2, 2)).tobytes(
                        "jpeg", jpg_quality=88
                    )
                actual = (
                    client.post("note-ocr", files={"file": ("line.jpg", jpeg)})
                    .raise_for_status()
                    .json()["text"]
                )
                if actual == label:
                    matched += 1
                else:
                    print(
                        "English OCR mismatch",
                        json.dumps([font, size, label, actual], ensure_ascii=True),
                        flush=True,
                    )
    print(f"English OCR exact lines: {matched}/{len(CASES) * 6}", flush=True)
    return matched
