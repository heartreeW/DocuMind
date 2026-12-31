"""Regression checks for interrupted progress and partial uploads."""

import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import server


class ProgressTests(unittest.TestCase):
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

    def test_deletion_waits_for_opening_preview_and_rejects_late_readers(self):
        folder = self.root / "demo"
        folder.mkdir()
        path = folder / "1.jpg"
        path.write_bytes(b"fixture")

        async def exercise():
            opened, proceed = asyncio.Event(), asyncio.Event()

            async def preview(scope, receive, send):
                opened.set()
                await proceed.wait()
                self.assertEqual(path.read_bytes(), b"fixture")

            task = asyncio.create_task(asyncio.sleep(0))
            await task
            server.jobs["demo"] = {"done": True, "task": task}
            app = server.JobFiles(preview)
            scope = {
                "type": "http",
                "method": "GET",
                "path": "/api/jobs/demo/1/preview/1.jpg",
            }
            first = asyncio.create_task(app(scope, None, None))
            await opened.wait()
            deleting = asyncio.create_task(server.delete("demo"))
            await asyncio.sleep(0)
            self.assertFalse(deleting.done())
            status = []

            async def receive_status(message):
                if "status" in message:
                    status.append(message["status"])

            await asyncio.wait_for(app(scope, None, receive_status), 1)
            self.assertEqual(status, [404])
            proceed.set()
            await asyncio.wait_for(asyncio.gather(first, deleting), 1)
            self.assertFalse(folder.exists())

        asyncio.run(exercise())

    def test_snapshot_history_and_stream_agree_after_pack_failure(self):
        url = "/api/jobs/demo"
        self.assertEqual(self.client.get(url + "/status").status_code, 404)
        server.jobs["demo"] = {
            "task": object(),
            "items": [{"name": "one.pdf", "ok": True}],
            "done": True,
            "error": "打包失败，请检查磁盘空间",
        }
        state = self.client.get(url + "/status").raise_for_status().json()
        self.assertEqual(state["id"], "demo")
        self.assertNotIn("task", state)
        self.assertEqual(state["error"], server.jobs["demo"]["error"])
        self.assertEqual([state], self.client.get("/api/history").json())
        event = self.client.get(url).text.strip().removeprefix("data: ")
        self.assertEqual(json.loads(event), state)
        self.assertEqual(self.client.get(url + "/DocuMind.zip").status_code, 409)

    def test_batch_total_checked_before_staging(self):
        # Scale down the byte limit without hitting the multipart envelope limit.
        with patch.object(server, "MB", 4096), patch("server.stage") as stage:
            response = self.client.post(
                "/api/jobs",
                files=[("files", ("x.pdf", b"x" * (25 * 4096 + 1))) for _ in range(4)],
                data={"config": "{}"},
            )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["detail"], "每次最多 20 个文件，总计 100 MB")
        stage.assert_not_called()
        self.assertFalse(list(self.root.iterdir()))
        self.assertFalse(server.jobs)

    def test_bad_second_file_removes_staged_first_file(self):
        response = self.client.post(
            "/api/jobs",
            files=[("files", ("a.pdf", b"%PDF-1.7")), ("files", ("b.pdf", b"invalid"))],
            data={"config": "{}"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(list(self.root.iterdir()))
        self.assertFalse(server.jobs)


class CancelTests(unittest.IsolatedAsyncioTestCase):
    async def test_two_tabs_cancel_without_interrupting_worker_cleanup(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(server, "root", Path(tmp)),
            patch.object(server, "jobs", {}),
        ):
            folder = server.root / "demo"
            folder.mkdir()
            started = asyncio.Event()
            cleaned = asyncio.Event()

            async def worker():
                try:
                    await asyncio.Event().wait()
                finally:
                    started.set()
                    await asyncio.sleep(0.02)
                    cleaned.set()

            task = asyncio.create_task(worker())
            server.jobs["demo"] = {"task": task}
            await asyncio.sleep(0)
            first = asyncio.create_task(server.delete("demo"))
            await asyncio.wait_for(started.wait(), 1)
            results = await asyncio.gather(first, server.delete("demo"))
            self.assertTrue(cleaned.is_set())
            self.assertTrue(all(r["deleted"] for r in results))
            self.assertFalse(folder.exists())
            self.assertFalse(server.jobs)
