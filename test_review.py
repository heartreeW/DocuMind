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
