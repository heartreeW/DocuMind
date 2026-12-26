import io
import os
import socket
import subprocess
import sys
import time
import zipfile

import httpx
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
        edit = {"text": "已核对 52347", "revision": 0}
        doc = url + "/1/document.md"
        assert c.put(doc, json=edit).raise_for_status().json()["revision"] == 1
        assert c.put(doc, json=edit).status_code == 409
        updated = zipfile.ZipFile(io.BytesIO(c.get(url + "/DocuMind.zip").content))
        assert updated.read("1/document.md").decode() == edit["text"]
        c.delete(url).raise_for_status()
finally:
    proc.terminate()
    proc.wait(timeout=20)
