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


def check_review(client):
    """Measure exact and reviewable identifiers separately in the actual app."""
    labels = [
        "Room302",
        "Meeting room 301",
        "DataCenter101",
        "TrackingID246",
        "Room 302",
        "Station 401",
    ]
    # Intentional lookalikes also have to survive an OCR review. Only
    # corroborated evidence may produce a proposed edit.
    controls = ["Ro0m302", "DataCenterl01"]
    files = []
    expected = []
    for font in ("helv", "tiro", "cour"):
        for text in labels + controls if font == "cour" else labels:
            with pymupdf.open() as doc:
                page = doc.new_page(width=650, height=150)
                page.insert_text((30, 90), text, fontname=font, fontsize=34)
                image = page.get_pixmap(matrix=pymupdf.Matrix(2, 2)).tobytes(
                    "jpeg", jpg_quality=88
                )
            expected.append(text)
            files.append(("files", (f"line-{len(files)}.jpg", image)))
    j = (
        client.post(
            "jobs",
            files=files,
            data={
                "config": json.dumps(
                    {
                        "mode": "auto",
                        "lang": 1,
                        "includeImages": False,
                        "labelLanguage": "en",
                    }
                )
            },
        )
        .raise_for_status()
        .json()["id"]
    )
    url = "jobs/" + j
    exact = suggested = flagged = 0
    try:
        client.get(url, timeout=240).raise_for_status()
        for i, target in enumerate(expected, 1):
            report = client.get(f"{url}/{i}/report.json").raise_for_status().json()
            image = report["images"][0]
            result = image["text"]
            assert image["engine"] == "local"
            variants = {
                result.replace(c["text"], c["suggestion"], 1)
                for c in image.get("checks", [])
                if c.get("evidence") and c.get("suggestion")
            }
            if target in controls:
                assert not (result == target and variants), (
                    "Suggested a change to a real mixed identifier"
                )
                if result != target and not image.get("checks"):
                    print("Mixed identifier needs further review", target, result)
                print(
                    "Mixed identifier control",
                    json.dumps(
                        [
                            target,
                            result,
                            sorted(variants),
                            [c.get("evidence") for c in image.get("checks", [])],
                        ]
                    ),
                )
                continue
            if result == target:
                exact += 1
                assert not variants, (
                    "Incorrect automatic review suggestion for a correct identifier"
                )
            elif target in variants:
                assert any(
                    c.get("rect") and c.get("region") and c.get("evidence")
                    for c in image["checks"]
                ), "Supported identifier corrections must include source geometry"
                suggested += 1
            elif image.get("checks"):
                flagged += 1
            else:
                print("Identifier requiring review", json.dumps([target, result]))
        print(
            f"Identifier review: {exact}/{len(expected) - len(controls)} exact, {suggested} correct suggestions, {flagged} flagged without matching suggestion."
        )
    finally:
        client.delete(url).raise_for_status()
