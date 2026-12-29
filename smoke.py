import io
import json
import os
import re
import sys
import tempfile
import zipfile
from pathlib import Path

import httpx


def make_samples(folder):
    """Create five files with distinct markers, including a raster-only input."""
    import pymupdf
    from openpyxl import Workbook
    from pptx import Presentation

    with pymupdf.open() as doc:
        page = doc.new_page(width=660, height=180)
        page.insert_text((45, 105), "Travel notebook", fontsize=51)
        page.get_pixmap(matrix=pymupdf.Matrix(2, 2)).save(folder / "test.jpg")
        page.insert_text((45, 150), "Meeting agenda", fontsize=24)
        doc.save(folder / "test.pdf")
    book = Workbook()
    book.active.append(["Item", "Count"])
    book.active.append(["Tickets", 12])
    book.save(folder / "test.xlsx")
    slides = Presentation()
    slide = slides.slides.add_slide(slides.slide_layouts[0])
    slide.shapes.title.text = "Train timetable"
    slides.save(folder / "test.pptx")

    # Minimal Word document using the existing standard library.
    with zipfile.ZipFile(folder / "test.docx", "w") as docx:
        docx.writestr("[Content_Types].xml", """<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
        </Types>""")
        docx.writestr("_rels/.rels", """<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
        </Relationships>""")
        docx.writestr("word/document.xml", """<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:body><w:p><w:r><w:t>旅行清单 Packing list</w:t></w:r></w:p></w:body>
        </w:document>""")


expected = {}
if len(sys.argv) == 1:
    samples = tempfile.TemporaryDirectory()
    folder_path = Path(samples.name)
    make_samples(folder_path)
    expected = {
        ".jpg": "Travel notebook",
        ".pdf": "Meeting agenda",
        ".xlsx": "Tickets",
        ".pptx": "Train timetable",
        ".docx": "旅行清单",
    }
else:
    folder_path = Path(sys.argv[1])

port = int(os.environ.get("DOCUMIND_PORT", "8765"))
c = httpx.Client(
    base_url=f"http://127.0.0.1:{port}/api/",
    headers={"x-documind": "1"},
    timeout=120,
    trust_env=False,
)
cfg = dict(ocr=True, extract=True, provider="local")
probe = c.post("test", json=cfg).raise_for_status().json()
print(probe)
assert probe.get("ok"), probe
r = c.post(
    "jobs",
    files=[
        ("files", (p.name, p.read_bytes())) for p in folder_path.glob("test.*")
    ],
    data={"config": json.dumps(cfg)},
)
print(r.text)
url = "jobs/" + r.json()["id"]
try:
    print(c.get(url).text.splitlines()[-2])
    z = zipfile.ZipFile(io.BytesIO(c.get(url + "/DocuMind.zip").content))
    assert not any("preview/" in name for name in z.namelist())
    for m in z.namelist():
        if m.endswith(".md"):
            body = z.read(m).decode()
            folder = m.split("/")[0]
            report = json.loads(z.read(folder + "/report.json"))
            if len(sys.argv) == 1:
                marker = expected.pop(Path(report["file"]).suffix)
                assert marker.casefold() in body.casefold(), (m, marker, body[:200])
            refs = re.findall(r"!\[.*?\]\((assets/[^)]+)\)", body)
            assert all(folder + "/" + ref in z.namelist() for ref in refs)
            assert all(im["path"] in refs for im in report["images"])
            if report["pages"]:
                assert c.get(url + "/" + folder + "/preview/1.jpg").content.startswith(
                    b"\xff\xd8"
                )
            if report["file"].endswith(("xlsx", "docx", "pptx")):
                assert c.get(url + "/" + folder + "/preview/text.txt").text.strip()
        if m.endswith(".md"):
            print(m, z.read(m).decode()[:160])
        if m.endswith(".json") and "report" in m:
            a = json.loads(z.read(m))
            print(
                a.get("warnings"), len(a.get("images", [])), a.get("formulas", [])[:1]
            )
    assert len([m for m in z.namelist() if m.endswith(".md")]) == 5
    assert not expected, expected
finally:
    c.delete(url).raise_for_status()
for name, data in [("fake.jpg", b"bad"), ("bad.exe", b"bad"), ("empty.pdf", b"")]:
    assert (
        c.post(
            "jobs", files={"files": (name, data)}, data={"config": json.dumps(cfg)}
        ).status_code
        == 400
    )
assert (
    c.post("test", json=cfg, headers={"Origin": "https://example.org"}).status_code
    == 403
)
r = c.post(
    "jobs",
    files={"files": ("demo.pdf", (folder_path / "test.pdf").read_bytes())},
    data={"config": json.dumps(cfg)},
)
url = "jobs/" + r.json()["id"]
c.delete(url).raise_for_status()
assert c.get(url).status_code == 404
if len(sys.argv) == 1:
    samples.cleanup()
print("Cleanup, cancellation, invalid uploads and origin checks passed.")
