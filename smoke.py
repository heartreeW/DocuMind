import io
import json
import re
import sys
import zipfile
from pathlib import Path

import httpx

c = httpx.Client(
    base_url="http://127.0.0.1:8765/api/",
    headers={"x-documind": "1"},
    timeout=120,
    trust_env=False,
)
cfg = dict(ocr=True, extract=True, provider="local")
print(c.post("test", json=cfg).text)
r = c.post(
    "jobs",
    files=[
        ("files", (p.name, p.read_bytes())) for p in Path(sys.argv[1]).glob("test.*")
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
    files={"files": ("demo.pdf", (Path(sys.argv[1]) / "test.pdf").read_bytes())},
    data={"config": json.dumps(cfg)},
)
url = "jobs/" + r.json()["id"]
c.delete(url).raise_for_status()
assert c.get(url).status_code == 404
print("Cleanup, cancellation, invalid uploads and origin checks passed.")
