import io
import json
import os
import socket
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import httpx
import pymupdf
from PIL import Image, ImageDraw, ImageFont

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
        z = zipfile.ZipFile(io.BytesIO(c.get(url + "/DocuMind.zip").content))
        print(z.read("1/report.json").decode())
        assert "52347" in z.read("1/document.md").decode().replace(" ", "")
        with zipfile.ZipFile(io.BytesIO(c.get(url + "/1/note.zip").content)) as note:
            assert "文字.md" in note.namelist()
            assert "assets/1.png" in note.namelist()
            assert not any(n.endswith(".json") for n in note.namelist())
        edit = {"text": "已核对 52347", "revision": 0}
        doc = url + "/1/document.md"
        assert c.put(doc, json=edit).raise_for_status().json()["revision"] == 1
        assert c.put(doc, json=edit).status_code == 409
        updated = zipfile.ZipFile(io.BytesIO(c.get(url + "/DocuMind.zip").content))
        assert updated.read("1/document.md").decode() == edit["text"]
        c.delete(url).raise_for_status()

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
