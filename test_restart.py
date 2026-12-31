"""Fault and privacy tests using temporary source files and recovery stores."""

import asyncio
import io
import json
import os
import tempfile
import time
import unittest
import uuid
import zipfile
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import recoveries
import server
from check_long_pdf import make_pdf


class RestartTests(unittest.TestCase):
    def setUp(self):
        self.temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.home = self.temp / "private"
        self.enterContext(patch.dict(os.environ, DOCUMIND_RECOVERY_HOME=str(self.home)))
        self.source = self.temp / "source.pdf"
        self.source.write_bytes(make_pdf(6, True))
        self.cfg = {
            "mode": "auto",
            "provider": "local",
            "pageRanges": [[2, 4, 6]],
            "labelLanguage": "interface",
            "lang": 1,
            "saveProgress": True,
        }
        self.j = uuid.uuid4().hex

    @contextmanager
    def service(self):
        with (
            tempfile.TemporaryDirectory() as d,
            patch.object(server, "root", Path(d)),
            patch.object(server, "jobs", {}),
            TestClient(
                server.app,
                base_url=f"http://127.0.0.1:{server.PORT}",
                headers={"X-DocuMind": "1"},
            ) as c,
        ):
            yield c

    def upload(self, c, cfg):
        return c.post(
            "/api/jobs",
            files={"files": ("文档 01.pdf", self.source.read_bytes())},
            data={"config": json.dumps(cfg)},
        )

    def save(self):
        return recoveries.create(self.j, self.source, "example.pdf", self.cfg)

    def test_restart_reuses_ocr_and_retains_selection(self):
        # The first worker emits two checkpoints, then fails. The second
        # service has a different temporary directory, and sees no old jobs.
        real = asyncio.create_subprocess_exec
        attempts = []
        script = """
import sys,json
from pathlib import Path
import convert
calls=[]
def local(cfg,image,layout):
    assert cfg=={"provider":"local"}
    calls.append(1)
    if first and len(calls)==3:
        raise OSError()
    return "Run"+("1" if first else "2")+" call"+str(len(calls))
convert.recognize=local
cfg=json.load(sys.stdin)
assert cfg['provider']=='local' and not cfg.get('key')
convert.convert(Path(sys.argv[1]),Path(sys.argv[2]),cfg)
assert len(calls)==(3 if first else 1)
"""

        async def create(binary, entry, source, out, **options):
            attempts.append(entry)
            return await real(
                binary,
                "-c",
                f"first={len(attempts) == 1}\n" + script,
                source,
                out,
                **options,
            )

        self.enterContext(patch.object(asyncio, "create_subprocess_exec", create))
        with self.service() as c:
            cfg = dict(
                self.cfg,
                key="sentinel-token",
                base="https://private.example",
                account="sensitive-account",
                model="fake",
                useSaved=True,
            )
            j = self.upload(c, cfg).raise_for_status().json()["id"]
            url = "/api/jobs/" + j
            c.get(url).raise_for_status()
            self.assertEqual(recoveries.list_saved(), [])
            info = c.get(url + "/status").json()
            self.assertTrue(info["saved"] and info["canResume"])
            self.assertEqual(info["items"][0]["failedPages"], [6])
            meta = (self.home / j / "job.json").read_text(encoding="utf-8")
            for secret in (
                "sentinel-token",
                "private.example",
                "sensitive-account",
                "useSaved",
                "fake",
            ):
                self.assertNotIn(secret, meta)
            self.assertEqual(c.get(url + "/0/source.pdf").status_code, 404)
        with self.service() as c:
            [record] = c.get("/api/history").json()
            self.assertTrue(record["recovered"] and record["canResume"])
            self.assertEqual(record["items"][0]["cachedPages"], 2)
            self.assertEqual(record["items"][0]["name"], "文档 01.pdf")
            self.assertEqual(c.post(url + "/resume", json={}).json()["id"], j)
            self.assertEqual(c.post(url + "/resume", json={}).status_code, 409)
            c.get(url).raise_for_status()
            report = c.get(url + "/1/report.json").json()
            self.assertEqual(report["sourcePages"], [2, 4, 6])
            self.assertEqual(report["reusedOcrPages"], [2, 4])
            self.assertEqual(
                [i["text"] for i in report["images"]],
                ["Run1 call1", "Run1 call2", "Run2 call1"],
            )
            self.assertFalse((self.home / j).exists())
            with zipfile.ZipFile(io.BytesIO(c.get(url + "/DocuMind.zip").content)) as z:
                self.assertFalse(
                    any(
                        p.endswith(("source.pdf", "job.json", "lease"))
                        for p in z.namelist()
                    )
                )
        with self.service() as c:
            self.assertEqual(c.get("/api/history").json(), [])
        self.assertEqual(len(attempts), 2)

    def test_damaged_record_can_be_removed(self):
        saved = self.save()
        saved.close()
        saved.source.write_bytes(b"%PDF-different")
        with self.service() as c:
            url = "/api/jobs/" + self.j
            self.assertEqual(c.post(url + "/resume", json={}).status_code, 409)
            self.assertFalse(server.jobs)
            saved.metadata.write_text("invalid")
            [record] = c.get("/api/history").json()
            self.assertFalse(record["canResume"])
            self.assertEqual(record["items"][0]["status"], "recoverCorrupt")
            c.delete(url).raise_for_status()
            self.assertFalse(saved.path.exists())

    def test_metadata_cannot_enable_remote_processing(self):
        saved = self.save()
        saved.close()
        meta = json.loads(saved.metadata.read_bytes())
        meta["settings"].update(
            mode="custom", provider="custom", base="https://example.org", vision=True
        )
        saved.metadata.write_text(json.dumps(meta))
        with self.service() as c, patch("server.connection") as connection:
            self.assertEqual(
                c.post("/api/jobs/" + self.j + "/resume", json={}).status_code, 409
            )
            self.assertFalse(server.jobs)
            connection.assert_not_called()

    def test_other_service_cannot_resume_or_collect_a_live_job(self):
        saved = self.save()
        self.addCleanup(saved.close)
        old = time.time() - recoveries.LIFETIME - 100
        os.utime(saved.metadata, (old, old))
        with self.service() as c:
            self.assertEqual(c.get("/api/history").json(), [])
            url = "/api/jobs/" + self.j
            self.assertEqual(c.delete(url).status_code, 409)
            self.assertEqual(c.post(url + "/resume", json={}).status_code, 409)
            self.assertTrue(saved.source.exists())
        saved.close()
        with self.service():
            self.assertFalse(saved.path.exists())

    def test_default_is_temporary_and_remote_jobs_are_rejected(self):
        self.source.write_bytes(make_pdf(6, False))
        with self.service() as c:
            for cfg in [
                dict(self.cfg, provider="openai", mode="ai"),
                dict(self.cfg, mode="custom", vision=True),
            ]:
                response = self.upload(c, cfg)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["detail"], "recoverLocalOnly")
            j = self.upload(c, dict(self.cfg, saveProgress=False)).json()["id"]
            c.get("/api/jobs/" + j)
            self.assertFalse(self.home.exists())

    def test_cancel_removes_staged_source_and_progress(self):
        with self.service() as c:
            j = self.upload(c, self.cfg).json()["id"]
            c.delete("/api/jobs/" + j).raise_for_status()
            self.assertFalse((self.home / j).exists())
            self.assertFalse((server.root / j).exists())
