import io
import json
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

import server
from convert import convert
from inspection import inspect_file


class ReviewTests(unittest.TestCase):
    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name)
        self.image = self.root / "sample.png"
        Image.new("RGB", (150, 130), "white").save(self.image)
        self.out = self.root / "demo/export/1"
        self.out.mkdir(parents=True)
        self.config = {
            "provider": "loopback",
            "model": "test",
            "name": "sample.png",
            "ocr": True,
            "extract": True,
            "vision": False,
        }

    def test_local_auto(self):
        self.assertTrue(inspect_file(self.image)["ocr"])
        with (
            patch("convert.recognize", return_value="Original") as model,
            patch("convert.diagnose") as probe,
        ):
            convert(self.image, self.out, dict(self.config, mode="auto", vision=True))
            probe.assert_not_called()
            self.assertEqual(model.call_count, 1)
            self.assertEqual(model.call_args.args[0]["provider"], "local")

    def test_review_and_revision(self):
        with (
            patch("convert.recognize", side_effect=["Rate 8.6%", "Rate 86%"]),
            patch("convert.diagnose", return_value=""),
        ):
            convert(self.image, self.out, self.config)
        info = json.loads((self.out / "report.json").read_text())
        self.assertIn("numbers", info["conflicts"][0]["reasons"])
        self.assertEqual(info["conflicts"][0]["localNumbers"], ["8.6%"])
        self.assertEqual(info["conflicts"][0]["modelNumbers"], ["86%"])
        self.assertIn("8.6%", (self.out / "document.md").read_text())
        data = {
            "done": True,
            "items": [{"ok": True, "name": "sample.png", "folder": "1"}],
        }
        with (
            patch.object(server, "root", self.root),
            patch.dict(server.jobs, {"demo": data}),
            TestClient(
                server.app,
                base_url=f"http://127.0.0.1:{server.PORT}",
                headers={"X-DocuMind": "1"},
            ) as c,
        ):
            url = "/api/jobs/demo/1/document.md"
            change = {"text": "核对完成 8.6%", "revision": 0}
            self.assertEqual(c.put(url, json=change).status_code, 200)
            self.assertEqual(c.put(url, json=change).status_code, 409)
            z = zipfile.ZipFile(
                io.BytesIO(c.get("/api/jobs/demo/DocuMind.zip").content)
            )
            self.assertEqual(z.read("1/document.md").decode(), change["text"])
            self.assertEqual(json.loads(z.read("manifest.json"))[0]["revision"], 1)
            self.assertIn("1/assets/1.png", z.namelist())
            self.assertEqual(
                json.loads(z.read("1/report.json"))["conflicts"], info["conflicts"]
            )

    def test_portable_note_includes_only_linked_local_assets(self):
        assets = self.out / "assets"
        assets.mkdir()
        (assets / "page-2.jpg").write_bytes(b"page")
        (assets / "3.png").write_bytes(b"removed")
        (self.out / "report.json").write_text("{}", encoding="utf-8")
        body = "# 笔记\r\n![图](assets/page-2.jpg)\r\n![other](../report.json)"
        (self.out / "document.md").write_bytes(body.encode("utf-8"))
        item = {"ok": True, "name": "笔记.pdf", "folder": "1"}
        job = {"done": True, "items": [item, {"ok": False, "folder": "2"}]}
        with (
            patch.object(server, "root", self.root),
            patch.dict(server.jobs, {"demo": job}),
            TestClient(server.app, base_url=f"http://127.0.0.1:{server.PORT}") as c,
        ):
            base = "/api/jobs/demo/1/"
            self.assertEqual(c.get(base + "assets/page-2.jpg").content, b"page")
            note = c.get(base + "note.zip")
            self.assertEqual(note.status_code, 200)
            self.assertIn("filename*=UTF-8''", note.headers["content-disposition"])
            with zipfile.ZipFile(io.BytesIO(note.content)) as z:
                self.assertEqual(set(z.namelist()), {"笔记.md", "assets/page-2.jpg"})
                self.assertEqual(z.read("笔记.md").decode(), body)
                self.assertEqual(z.read("笔记.md"), c.get(base + "document.md").content)
            item["includeImages"] = False
            with zipfile.ZipFile(io.BytesIO(c.get(base + "note.zip").content)) as z:
                self.assertEqual(z.namelist(), ["笔记.md"])
            for number in [0, 2, 3]:
                self.assertEqual(
                    c.get(f"/api/jobs/demo/{number}/note.zip").status_code, 404
                )
            job["done"] = False
            self.assertEqual(c.get(base + "note.zip").status_code, 409)

    def test_asset_links_with_titles_and_relative_paths(self):
        for dest in [
            './assets/1.png "ticket"',
            "<./assets/1.png> '旅程'",
            " assets/1.png (行程) ",
            "<assets/1.png>",
        ]:
            matches = server.ASSET_LINK.findall(f"![图]({dest})")
            self.assertEqual([a or b for a, b in matches], ["assets/1.png"])
        for dest in [
            "../assets/1.png",
            "assets/../1.png",
            "./assets/1.html",
            "https://a/1.png",
        ]:
            self.assertFalse(server.ASSET_LINK.search(f"![图]({dest})"))

    def test_note_ocr_is_local_and_ephemeral(self):
        with (
            patch.object(server, "root", self.root),
            patch("server.recognize", return_value="原文 AI") as read,
            TestClient(
                server.app,
                base_url=f"http://127.0.0.1:{server.PORT}",
                headers={"X-DocuMind": "1"},
            ) as client,
        ):
            form = {"file": ("note.png", self.image.read_bytes())}
            response = client.post("/api/note-ocr", files=form)
            self.assertEqual(response.json(), {"text": "原文 AI"})
            config, image = read.call_args.args
            self.assertEqual(config, {"provider": "local"})
            self.assertFalse(image.exists())
            self.assertEqual(
                client.post(
                    "/api/note-ocr", files=form, data={"provider": "custom"}
                ).status_code,
                400,
            )
            self.assertEqual(
                client.post(
                    "/api/note-ocr", files={"file": ("not.png", b"no")}
                ).status_code,
                400,
            )
            self.assertEqual(read.call_count, 1)
