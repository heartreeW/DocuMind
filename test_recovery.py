"""Exercise recovery with a deterministic OCR failure, without any external service."""

import asyncio
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import server
from check_long_pdf import make_pdf
from checkpoints import checkpointed_ocr, page_selection


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(server, "root", self.root))
        self.enterContext(patch.object(server, "jobs", {}))
        self.client = self.enterContext(
            TestClient(
                server.app,
                base_url=f"http://127.0.0.1:{server.PORT}",
                headers={"X-DocuMind": "1"},
            )
        )

    def upload(self, data, **cfg):
        return self.client.post(
            "/api/jobs",
            files={"files": ("original.pdf", data)},
            data={"config": json.dumps({"mode": "auto", "lang": 1, **cfg})},
        )

    def test_input_and_source_numbers(self):
        data = make_pdf(5, False)
        self.assertEqual(page_selection([3, 1, 3], 5), [1, 3])
        for invalid in ([[0]], [[True]], [[1.2]], [[301]], [[1], [2]], "2"):
            self.assertEqual(self.upload(data, pageRanges=invalid).status_code, 400)
        self.assertFalse(server.jobs)
        j = self.upload(data, pageRanges=[[1, 6]]).json()["id"]
        url = "/api/jobs/" + j
        self.client.get(url)
        self.assertEqual(
            self.client.get(url + "/status").json()["items"][0]["status"],
            "pageRangeError",
        )
        self.assertFalse((self.root / j / "0").exists())

    def test_retry_only_failed_recognition_and_preserve_previous_result(self):
        real_create = asyncio.create_subprocess_exec
        script = """
import sys,json
from pathlib import Path
import convert
calls=[]
def fake(cfg,path,layout):
    calls.append(1)
    if len(calls)==2 and fail:
        raise OSError('synthetic failure')
    return 'Reference '+str(len(calls))
convert.recognize=fake
convert.convert(Path(sys.argv[1]),Path(sys.argv[2]),json.load(sys.stdin))
assert len(calls)==(3 if fail else 1),len(calls)
"""
        attempts = []

        async def create(binary, entry, source, out, **options):
            attempts.append(entry)
            return await real_create(
                binary,
                "-c",
                f"fail={len(attempts) == 1}\n" + script,
                source,
                out,
                **options,
            )

        self.enterContext(patch.object(asyncio, "create_subprocess_exec", create))
        response = self.upload(
            make_pdf(6, True), pageRanges=[[6, 2, 4]], key="synthetic-key"
        )
        j = response.raise_for_status().json()["id"]
        url = "/api/jobs/" + j
        self.client.get(url)
        status = self.client.get(url + "/status").json()
        self.assertEqual(status["items"][0]["failedPages"], [4])
        self.assertTrue(status["canResume"])
        self.assertNotIn("synthetic-key", json.dumps(server.jobs[j]["options"]))
        previous = self.client.get(url + "/1/document.md").content
        bundle = self.client.get(url + "/DocuMind.zip").content
        with zipfile.ZipFile(io.BytesIO(bundle)) as z:
            self.assertFalse(
                any("source.pdf" in key or "resume" in key for key in z.namelist())
            )
        self.assertEqual(self.client.get(url + "/0/resume/2/anything").status_code, 404)
        j2 = self.client.post(url + "/resume", json={}).raise_for_status().json()["id"]
        self.assertNotEqual(j, j2)
        self.assertEqual(self.client.post(url + "/resume", json={}).status_code, 409)
        next_url = "/api/jobs/" + j2
        self.client.get(next_url)
        report = self.client.get(next_url + "/1/report.json").json()
        self.assertEqual(report["sourcePages"], [2, 4, 6])
        self.assertEqual(report["reusedOcrPages"], [2, 6])
        self.assertTrue(all(i.get("text") for i in report["images"]))
        self.assertFalse(self.client.get(next_url + "/status").json().get("canResume"))
        self.assertEqual(self.client.get(url + "/1/document.md").content, previous)
        for job in (j, j2):
            self.assertFalse((self.root / job / "0").exists())
            self.client.delete("/api/jobs/" + job).raise_for_status()
            self.assertFalse((self.root / job).exists())

    def test_corrupt_cache_or_different_source_forces_a_new_read(self):
        image = self.root / "image.png"
        image.write_bytes(b"first")
        cache = self.root / "cache"

        def fake(cfg, path, layout):
            return path.read_text()

        def read():
            return checkpointed_ocr(cache, image, [], fake)

        self.assertEqual(read(), ("first", False))
        self.assertEqual(read(), ("first", True))
        record = next(cache.glob("*.json"))
        data = json.loads(record.read_bytes())
        data["text"] = "changed after save"
        record.write_text(json.dumps(data))
        self.assertEqual(read(), ("first", False))
        record.write_bytes(b"bad")
        self.assertEqual(read(), ("first", False))
        image.write_bytes(b"second")
        self.assertEqual(read(), ("second", False))
