import io
import json
import os
import socket
import subprocess
import sys
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import httpx
import pymupdf
from english_samples import check_english, check_lookalikes, check_review
from PIL import Image, ImageDraw, ImageFont


class Catalog(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/v1/models":
            self.send_error(404)
            return
        body = json.dumps(
            {
                "data": [
                    {"id": "scan", "input_modalities": ["text", "image"]},
                    {"id": "notes", "input_modalities": ["text"]},
                ]
            }
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def check_repeated_record(client):
    """Two identical page-leading transactions must survive in the saved ZIP."""
    with pymupdf.open() as pdf:
        for top, other in (
            (685, ("SKU 13", "May", "USD 101.53")),
            (55, ("SKU 14", "June", "USD 230.00")),
        ):
            page = pdf.new_page(width=600, height=800)
            for i in range(3):
                page.draw_line((40, top + i * 30), (490, top + i * 30))
            for j in range(4):
                page.draw_line((40 + 150 * j, top), (40 + 150 * j, top + 60))
            for i, row in enumerate((("SKU 12", "April", "USD 800.99"), other)):
                for j, value in enumerate(row):
                    page.insert_text(
                        (48 + 150 * j, top + 18 + 30 * i), value, fontsize=10
                    )
        data = pdf.tobytes()
    job = (
        client.post(
            "jobs",
            files={"files": ("billing.pdf", data)},
            data={
                "config": json.dumps(
                    {"mode": "faithful", "joinTables": True, "lang": 1}
                )
            },
        )
        .raise_for_status()
        .json()
    )
    url = "jobs/" + job["id"]
    try:
        client.get(url).raise_for_status()
        with zipfile.ZipFile(
            io.BytesIO(client.get(url + "/DocuMind.zip").raise_for_status().content)
        ) as archive:
            body = archive.read("1/document.md").decode()
            assert (
                body.count("USD 800.99") == 2
                and body.count("USD 101.53") == 1
                and body.count("USD 230.00") == 1
            ), body
            events = json.loads(archive.read("1/report.json"))["pdfDetails"]
            assert not any(x["kind"] == "pdfJoined" for x in events)
        print("Two identical page-leading amounts retained in the ZIP.")
    finally:
        client.delete(url).raise_for_status()


def check_late_contract(client):
    """Check inventory and conversion agree even after a long preface."""
    with pymupdf.open() as doc:
        for _ in range(8):
            page = doc.new_page(width=600, height=800)
            page.insert_text(
                (40, 38),
                "Account information and supporting details for the upcoming section.\n"
                * 48,
                fontsize=10,
            )
        for text in ("Service Agreement\nBetween Alice and Bob", "Signatures"):
            doc.new_page().insert_text((40, 38), text, fontsize=10)
        file = ("long.pdf", doc.tobytes())
    inventory = client.post("inspect", files={"file": file}).raise_for_status().json()
    assert (
        inventory["characters"] > 24000 and inventory["documentType"] == "docContract"
    )
    assert not inventory["ocr"]
    job = (
        client.post("jobs", files={"files": file}, data={"config": '{"mode":"auto"}'})
        .raise_for_status()
        .json()
    )
    url = "jobs/" + job["id"]
    try:
        client.get(url).raise_for_status()
        view = client.get(url + "/1/review.json").raise_for_status().json()
        assert view["report"]["classification"]["documentType"] == "docContract"
        assert "Signatures" in view["text"] and not view["report"]["images"]
        print("Late contract evidence matched in inspection and conversion.")
    finally:
        client.delete(url).raise_for_status()


def check_catalog(client):
    with HTTPServer(("127.0.0.1", 0), Catalog) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            cfg = {
                "provider": "loopback",
                "base": f"http://127.0.0.1:{server.server_port}/v1",
            }
            data = client.post("models", json=cfg).raise_for_status().json()
            assert data["models"] == ["notes", "scan"]
            assert data["imageSupport"] == {"notes": "text", "scan": "image"}
            print("Packaged model catalog and image support passed.")
        finally:
            server.shutdown()
            thread.join()


with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
proc = subprocess.Popen(
    [sys.argv[1], "--test"], env=dict(os.environ, DOCUMIND_PORT=str(port))
)
try:
    with httpx.Client(
        base_url=f"http://127.0.0.1:{port}/api/",
        trust_env=False,
        timeout=120,
        headers={"X-DocuMind": "1"},
    ) as c:
        for _ in range(120):
            assert proc.poll() is None
            try:
                if c.get("health").is_success:
                    break
            except httpx.ConnectError:
                pass
            time.sleep(0.5)
        else:
            raise RuntimeError("Startup timeout")
        check_catalog(c)
        img = Image.new("RGB", (600, 180), "white")
        font = (
            "arial.ttf"
            if sys.platform == "win32"
            else "/System/Library/Fonts/Helvetica.ttc"
        )
        ImageDraw.Draw(img).text(
            (50, 20), "52347", fill="black", font=ImageFont.truetype(font, 100)
        )
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        inventory = (
            c.post("inspect", files={"file": ("文字.png", buf.getvalue())})
            .raise_for_status()
            .json()
        )
        assert inventory["ocr"] and inventory["images"] == 1
        selected = c.post("note-ocr", files={"file": ("note.png", buf.getvalue())})
        assert "52347" in selected.raise_for_status().json()["text"].replace(" ", "")
        print("On-demand note OCR passed.")
        r = c.post(
            "jobs",
            files={"files": ("文字.png", buf.getvalue())},
            data={
                "config": '{"mode":"auto","provider":"local","ocr":true,"extract":true}'
            },
        )
        url = "jobs/" + r.raise_for_status().json()["id"]
        print(c.get(url).text[-400:])
        snapshot = c.get(url + "/status").raise_for_status().json()
        assert snapshot["done"] and snapshot["items"][0]["ok"]
        assert snapshot["id"] == url.split("/")[-1]
        assert snapshot in c.get("history").raise_for_status().json()
        z = zipfile.ZipFile(io.BytesIO(c.get(url + "/DocuMind.zip").content))
        print(z.read("1/report.json").decode())
        assert "52347" in z.read("1/document.md").decode().replace(" ", "")
        # Exercise both packaged local reads on just the digit area.
        region = (
            c.post(
                url + "/1/region-ocr",
                json={"path": "assets/1.png", "rect": [0.04, 0.02, 0.64, 0.94]},
            )
            .raise_for_status()
            .json()
        )
        readings = region["readings"]
        expected = (
            ["RapidOCR", "RapidOCR ×2"]
            if sys.platform == "win32"
            else ["Apple Vision", "RapidOCR"]
        )
        assert len(readings) == 2, region
        assert [r["engine"] for r in readings] == expected, region
        assert all(
            r["numbers"] == ["52347"] and r["text"].strip() == "52347" for r in readings
        ), region
        assert region["numbersDiffer"] is False, region
        print("Both local region OCR readings matched 52347.")
        with zipfile.ZipFile(io.BytesIO(c.get(url + "/1/note.zip").content)) as note:
            assert "文字.md" in note.namelist()
            markdown = c.get(url + "/1/document.md").raise_for_status().content
            assert b"\r" not in markdown
            assert note.read("文字.md") == z.read("1/document.md") == markdown
            print("Markdown bytes match across single, note and batch downloads.")
            assert "assets/1.png" in note.namelist()
            assert not any(n.endswith(".json") for n in note.namelist())
        edit = {
            "text": '已核对 52347\n\n![原图](<./assets/1.png> "票据")',
            "revision": 0,
        }
        snapshot = url + "/1/review.json"
        original = c.get(snapshot).raise_for_status().json()
        assert original["text"].encode() == markdown
        assert original["report"]["revision"] == 0
        edit["reviewPending"] = []
        doc = url + "/1/document.md"
        assert c.put(doc, json=edit).raise_for_status().json()["revision"] == 1
        assert c.put(doc, json=edit).status_code == 409
        saved = c.get(snapshot).raise_for_status().json()
        assert saved["text"] == edit["text"]
        assert saved["report"] == dict(original["report"], revision=1, reviewPending=[])
        print("Review snapshot and stale revision protection verified.")
        with zipfile.ZipFile(io.BytesIO(c.get(url + "/1/note.zip").content)) as note:
            assert note.read("文字.md").decode() == edit["text"]
            assert note.read("assets/1.png") == buf.getvalue()
            print("Edited image link retained original bytes.")
        updated = zipfile.ZipFile(io.BytesIO(c.get(url + "/DocuMind.zip").content))
        assert updated.read("1/document.md").decode() == edit["text"]
        c.delete(url).raise_for_status()
        assert c.get(url + "/status").status_code == 404
        print("Progress snapshot, history and deletion passed.")

        # An otherwise scanned page may have a native header. Verify that
        # Source fidelity still reads the body, with the packaged OCR engine.
        with pymupdf.open() as pdf:
            page = pdf.new_page(width=660, height=260)
            page.insert_text((32, 20), "Invoice")
            page.insert_image((30, 50, 630, 230), stream=buf.getvalue())
            mixed = pdf.tobytes()
        r = c.post(
            "jobs",
            files={"files": ("mixed.pdf", mixed)},
            data={"config": '{"mode":"faithful"}'},
        )
        url = "jobs/" + r.raise_for_status().json()["id"]
        c.get(url).raise_for_status()
        with zipfile.ZipFile(
            io.BytesIO(c.get(url + "/DocuMind.zip").content)
        ) as archive:
            body = archive.read("1/document.md").decode()
            assert "Invoice" in body and "52347" in body.replace(" ", "")
            assert "pdfMixed" in archive.read("1/report.json").decode()
        c.delete(url).raise_for_status()
        print("Mixed PDF passed with native header and scanned digits.")
        # A seam through the digits must not split the word into two OCR calls.
        with pymupdf.open() as pdf:
            page = pdf.new_page(width=660, height=260)
            page.insert_text((32, 20), "Invoice")
            for y in (0, 90):
                strip = io.BytesIO()
                img.crop((0, y, 600, y + 90)).save(strip, format="PNG")
                page.insert_image((30, 50 + y, 630, 140 + y), stream=strip.getvalue())
            page = pdf.new_page(width=600, height=800)
            page.draw_line((40, 50), (560, 50))
            for n in range(4):
                for x, col in ((40, "Left"), (320, "Right")):
                    page.insert_text(
                        (x, 100 + 50 * n), f"{col} report paragraph {n}.", fontsize=10
                    )
            mixed = pdf.tobytes()
        r = c.post(
            "jobs",
            files={"files": ("split.pdf", mixed)},
            data={"config": '{"mode":"faithful"}'},
        )
        url = "jobs/" + r.raise_for_status().json()["id"]
        try:
            c.get(url).raise_for_status()
            with zipfile.ZipFile(
                io.BytesIO(c.get(url + "/DocuMind.zip").raise_for_status().content)
            ) as archive:
                body = archive.read("1/document.md").decode()
                info = json.loads(archive.read("1/report.json"))
                assert (
                    body.count("Invoice") == 1
                    and body.replace(" ", "").count("52347") == 1
                ), body
                assert body.index("Left report paragraph 3") < body.index(
                    "Right report paragraph 0"
                ), body
                assert any(e.get("strips") == 2 for e in info["pdfDetails"]), info[
                    "pdfDetails"
                ]
        finally:
            c.delete(url).raise_for_status()
        print("Split scan and two-column reading order passed.")
        # Exercise both OCR-layer selection and grouped table recovery in
        # the frozen executable, including the ZIP report and blank cells.
        with pymupdf.open() as pdf:
            page = pdf.new_page(width=600, height=180)
            page.insert_image(page.rect, stream=buf.getvalue())
            page.insert_text((50, 90), "52347", render_mode=3)
            page = pdf.new_page(width=600, height=300)
            for y in (60, 105, 165):
                page.draw_line((40, y), (540, y))
            for i in range(6):
                x = 40 + 100 * i
                page.draw_line((x, 105 if i in (2, 4) else 60), (x, 165))
            page.insert_text((210, 76), "Spring")
            page.insert_text((410, 76), "Autumn")
            for y, row in (
                (97, ("Area", "New", "Old", "New", "Old")),
                (122, ("West", "52", "", "34", "80")),
                (145, ("East", "21", "65", "", "0")),
            ):
                for i, value in enumerate(row):
                    if value:
                        page.insert_text((50 + i * 100, y), value, fontsize=10)
            sample = pdf.tobytes()
        r = c.post(
            "jobs",
            files={"files": ("layers.pdf", sample)},
            data={"config": '{"mode":"auto","structure":true}'},
        )
        url = "jobs/" + r.raise_for_status().json()["id"]
        try:
            c.get(url).raise_for_status()
            with zipfile.ZipFile(
                io.BytesIO(c.get(url + "/DocuMind.zip").raise_for_status().content)
            ) as archive:
                assert archive.testzip() is None
                body = archive.read("1/document.md").decode()
                info = json.loads(archive.read("1/report.json"))
                assert body.replace(" ", "").count("52347") == 1, body
                assert info["images"][0]["engine"] in ("local", "pdf")
                assert (
                    "| Area | Spring / New | Spring / Old | Autumn / New | Autumn / Old |"
                    in body
                ), body
                assert "| West | 52 |  | 34 | 80 |" in body, body
                assert "| East | 21 | 65 |  | 0 |" in body, body
                assert any(
                    e["kind"] == "pdfTable" and e["page"] == 2 and e["rows"] == 2
                    for e in info["pdfDetails"]
                )
        finally:
            c.delete(url).raise_for_status()
        print("Hidden OCR layer and grouped table with blank cells passed.")
        # Geometry and text preservation must pass on both native engines.
        # Report OCR character differences separately from shifted cells.
        subprocess.run(
            [
                sys.executable,
                str(Path(__file__).resolve().parents[1] / "check_scan_tables.py"),
                "--port",
                str(port),
                "--layout-only",
            ],
            check=True,
            timeout=480,
        )
        # Record strict matches independently of whether conversion succeeded.
        check_late_contract(c)
        check_repeated_record(c)
        check_review(c)
        check_lookalikes(c)
        exact = check_english(c)
        if sys.platform == "win32":
            assert exact >= 131, "Below the RC1 RapidOCR baseline"
        subprocess.run(
            [
                sys.executable,
                str(Path(__file__).resolve().parents[1] / "check_samples.py"),
                "--installed",
            ],
            check=True,
            env=dict(os.environ, DOCUMIND_PORT=str(port)),
            timeout=300,
        )
finally:
    proc.terminate()
    proc.wait(timeout=20)
