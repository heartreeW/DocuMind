"""Revision-safe OCR decisions and zipped conversion results."""

import json
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

import server


class ReviewProgressTests(unittest.TestCase):
    base = "/api/jobs/proof/1/"

    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        root = Path(workspace.name)
        self.folder = root / "proof"
        self.out = self.folder / "export/1"
        self.out.mkdir(parents=True)
        self.job = {
            "done": True,
            "items": [{"folder": "1", "ok": True, "name": "id.png"}],
        }
        self.enterContext(patch.object(server, "root", root))
        self.enterContext(patch.dict(server.jobs, {"proof": self.job}))
        self.client = self.enterContext(
            TestClient(
                server.app,
                base_url=f"http://127.0.0.1:{server.PORT}",
                headers={"X-DocuMind": "1"},
            )
        )
        self.report = {
            "revision": 0,
            "images": [{"checks": [{"text": "Al", "offsets": [3, 6]}]}],
        }
        self.text = "🎯 Al Al"
        (self.out / "report.json").write_text(json.dumps(self.report), encoding="utf8")
        (self.out / "document.md").write_text(self.text, encoding="utf8")

    def put(self, **kwargs):
        return self.client.put(
            self.base + "document.md", json={"revision": 0, "text": self.text, **kwargs}
        ).status_code

    def snapshot(self):
        r = self.client.get(self.base + "review.json")
        self.assertEqual(r.status_code, 200)
        self.assertIn("no-store", r.headers["cache-control"])
        return r.json()

    def test_resume_and_keep(self):
        self.assertEqual(self.snapshot(), {"text": self.text, "report": self.report})
        edit = "🎯 Alice Al"
        self.assertEqual(self.put(text=edit, reviewPending=[[6, 9]]), 200)
        self.assertEqual(self.put(reviewPending=[]), 409)
        self.assertEqual(self.put(text=edit, revision=1, reviewPending=[[3, 3]]), 400)
        expected = dict(self.report, revision=1, reviewPending=[[6, 9]])
        self.assertEqual(self.snapshot(), {"text": edit, "report": expected})
        with zipfile.ZipFile(self.folder / "DocuMind.zip") as z:
            self.assertEqual(json.loads(z.read("1/report.json")), expected)
            self.assertEqual(z.read("1/document.md").decode(), edit)
        self.assertEqual(self.put(text=edit, revision=1, reviewPending=[]), 200)
        self.assertEqual(self.snapshot()["report"]["reviewPending"], [])
        self.assertEqual(self.put(text=edit, revision=2, reviewPending=[[6, 9]]), 400)

    def test_no_untrusted_positions(self):
        for invalid in [
            None,
            {},
            True,
            [[3, 2]],
            [[3, 3], [3, 6]],
            [[3, 3], [6, 3]],
            [[6, 3], [3, 6]],
            [[2, 3]],
            [[3, False]],
            [[3, 3.0]],
            [3],
            [[3, 3]] * 5001,
        ]:
            self.assertEqual(self.put(reviewPending=invalid), 400)
        self.assertEqual(self.put(revision=False), 409)
        for body in [b"[]", b"{", b'{"text":"\\ud800"}']:
            self.assertEqual(
                self.client.put(self.base + "document.md", content=body).status_code,
                400,
            )
        self.assertEqual(self.snapshot()["report"], self.report)
        self.assertFalse((self.folder / "DocuMind.zip").exists())

    def test_atomic_and_legacy(self):
        with patch.object(Path, "replace", autospec=True, side_effect=OSError):
            self.assertEqual(self.put(reviewPending=[[6, 6]]), 500)
        self.assertEqual(self.snapshot()["report"], self.report)
        self.assertEqual(self.put(reviewPending=[[6, 6]]), 200)
        self.assertEqual(self.put(revision=1, text="manual"), 200)
        self.assertNotIn("reviewPending", self.snapshot()["report"])
        self.job["done"] = False
        self.assertEqual(self.client.get(self.base + "review.json").status_code, 409)
