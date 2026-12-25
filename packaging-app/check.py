import io, time, subprocess, sys, zipfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import httpx

proc = subprocess.Popen([sys.argv[1], "--test"])
try:
    with httpx.Client(
        base_url="http://127.0.0.1:8765/api/",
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
        r = c.post(
            "jobs",
            files={"files": ("文字.png", buf.getvalue())},
            data={"config": '{"provider":"local","ocr":true,"extract":true}'},
        )
        url = "jobs/" + r.raise_for_status().json()["id"]
        print(c.get(url).text[-400:])
        z = zipfile.ZipFile(io.BytesIO(c.get(url + "/DocuMind.zip").content))
        print(z.read("1/report.json").decode())
        assert "52347" in z.read("1/document.md").decode().replace(" ", "")
        c.delete(url).raise_for_status()
finally:
    proc.terminate()
    proc.wait(timeout=20)
