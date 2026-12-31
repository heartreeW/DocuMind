"""Compare exact OCR lines on generated English samples in an installed app."""

import io
import json
import zipfile

import pymupdf
from PIL import Image, ImageFilter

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


def check_lookalikes(client):
    """Exercise both the native OCR engine and its actual saved review anchors."""
    samples = [
        (font, 18, text, True)
        for font in ("cour", "helv", "tiro", "hebo", "coit", "tibi")
        for text in ("Office 401", "Office401")
    ] + [
        ("cour", 27, "Proof203", False),
        ("cour", 27, "Pr00f203", False),
        ("tibi", 27, "Shelfl01", True),
        ("tibi", 27, "Shelflo1", True),
    ]
    files = []
    for font, size, text, blur in samples:
        with pymupdf.open() as doc:
            page = doc.new_page(width=650, height=150)
            page.insert_text((30, 90), text, fontname=font, fontsize=size)
            data = page.get_pixmap(matrix=pymupdf.Matrix(2, 2)).tobytes(
                "jpeg", jpg_quality=88
            )
        if blur:
            buf = io.BytesIO()
            with Image.open(io.BytesIO(data)) as im:
                im.filter(ImageFilter.GaussianBlur(1.05)).save(buf, "JPEG", quality=55)
            data = buf.getvalue()
        png = io.BytesIO()
        with Image.open(io.BytesIO(data)) as im:
            im.convert("RGB").save(png, "PNG")
        files.append(("files", (f"look-{len(files)}.png", png.getvalue())))
    cfg = {"mode": "auto", "lang": 1, "includeImages": True, "labelLanguage": "en"}
    result = client.post("jobs", files=files, data={"config": json.dumps(cfg)})
    url = "jobs/" + result.raise_for_status().json()["id"]
    try:
        client.get(url, timeout=240).raise_for_status()
        data = client.get(url + "/DocuMind.zip").raise_for_status().content
        exact = reviewed = extra = 0
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for i, (font, _, expected, _) in enumerate(samples, 1):
                image = json.loads(archive.read(f"{i}/report.json"))["images"][0]
                md = archive.read(f"{i}/document.md").decode()
                assert image["engine"] == "local"
                assert archive.read(f"{i}/" + image["path"]) == files[i - 1][1][1]
                reading = image["text"]
                assert reading.strip() and reading in md.replace("  \n", "\n")
                checks = image.get("checks", [])
                for check in checks:
                    if check.get("evidence") in (
                        "letterHeight",
                        "wordGap",
                        "digitShapes",
                    ):
                        assert not check.get("suggestion")
                        assert check.get("rect") and check.get("region")
                        assert len(check["offsets"]) == 1
                        start = 2 * check["offsets"][0]
                        assert md.encode("utf-16-le").startswith(
                            check["text"].encode("utf-16-le"), start
                        )
                if reading == expected:
                    exact += 1
                    extra += bool(checks)
                    assert not any(c.get("suggestion") for c in checks)
                else:
                    reviewed += any(c.get("offsets") for c in checks)
                    print(
                        "Lookalike difference",
                        json.dumps(
                            [font, expected, reading, [c["reason"] for c in checks]]
                        ),
                    )
        print(
            f"Lookalike review: {exact}/{len(samples)} exact, {reviewed} flagged errors, {extra} correct lines flagged."
        )
    finally:
        client.delete(url).raise_for_status()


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
