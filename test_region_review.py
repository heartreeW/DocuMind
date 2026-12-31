"""Local region review, independent of installed OCR engines and credentials."""

import asyncio
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from PIL import Image

import region_review
import server

FULL = [0, 0, 1, 1]
BASE = f"http://127.0.0.1:{server.PORT}"
HEADERS = {"X-DocuMind": "1"}
URL = "/api/jobs/demo/1/region-ocr"


class RegionTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.asset = self.root / "source.png"
        Image.new("RGB", (100, 60), "white").save(self.asset)

    def read(self, platform):
        with patch.object(region_review, "sys", SimpleNamespace(platform=platform)):
            try:
                return region_review.read_region(self.asset, FULL, self.root)
            finally:
                self.assertEqual(list(self.root.iterdir()), [self.asset])

    def test_selection_uses_display_orientation_and_rounds_outward(self):
        original = Image.new("RGB", (100, 60), "white")
        original.paste("blue", (0, 0, 50, 60))
        exif = Image.Exif()
        exif[274] = 6
        original.save(self.asset, exif=exif)
        selected = region_review.region_image(self.asset, [0.251, 0.001, 0.749, 0.499])
        self.assertEqual(selected.size, (30, 50))
        self.assertEqual(selected.getextrema(), ((0, 0), (0, 0), (255, 255)))

    def test_rejects_bad_geometry_before_ocr(self):
        for rect in (
            None,
            [],
            "all",
            [False, 0, 1, 1],
            [float("nan"), 0, 1, 1],
            [-0.1, 0, 1, 1],
            [0, 0, 1, 1.01],
            [0.7, 0, 0.2, 1],
            [0, 0, 0.03, 1],
        ):
            with self.subTest(rect=rect), self.assertRaises(ValueError):
                region_review.region_image(self.asset, rect)

    def test_oversized_source_rejected_before_decode(self):
        with patch.object(Image, "open") as opened, self.assertRaises(ValueError):
            source = opened.return_value.__enter__.return_value
            source.width, source.height = 6000, 5000
            region_review.region_image(self.asset, [0, 0, 0.01, 0.01])
        source.load.assert_not_called()

    def test_macos_uses_only_local_engines_and_compares_numeric_values(self):
        with (
            patch.object(
                region_review, "recognize", return_value=" Total 1,234.50 at 8.6% "
            ) as vision,
            patch.object(
                region_review, "rapid_text", return_value="Total 1234.50 at 86%"
            ) as rapid,
        ):
            result = self.read("darwin")
        path = vision.call_args.args[1]
        vision.assert_called_once_with({"provider": "local"}, path)
        rapid.assert_called_once_with(path)
        self.assertNotEqual(path, self.asset)
        self.assertFalse(path.parent.exists())
        self.assertTrue(result["numbersDiffer"])
        first, second = result["readings"]
        self.assertEqual(first["engine"], "Apple Vision")
        self.assertEqual(first["text"], "Total 1,234.50 at 8.6%")
        self.assertEqual(first["numbers"], ["1234.50", "8.6%"])
        self.assertEqual(second["engine"], "RapidOCR")
        self.assertEqual(second["numbers"], ["1234.50", "86%"])

    def test_windows_uses_two_distinct_scales_and_normalizes_amounts(self):
        sizes = []

        def rapid(path):
            with Image.open(path) as frame:
                sizes.append(frame.size)
            return "成本 (1,250.00)" if len(sizes) == 1 else "Cost (1250.00)"

        with (
            patch.object(region_review, "recognize") as vision,
            patch.object(region_review, "rapid_text", side_effect=rapid),
        ):
            result = self.read("win32")
        vision.assert_not_called()
        self.assertEqual(sizes, [(424, 264), (848, 528)])
        self.assertEqual(
            [r["engine"] for r in result["readings"]], ["RapidOCR", "RapidOCR ×2"]
        )
        self.assertFalse(result["numbersDiffer"])
        self.assertEqual(result["readings"][0]["numbers"], ["(1250.00)"])

    def test_independent_failure_empty_or_oversized_text_and_cleanup(self):
        for vision, rapid, expected in (
            (RuntimeError("hidden"), "52347", "RapidOCR"),
            ("52347", OSError("hidden"), "Apple Vision"),
            (" ", "x" * 40001, None),
        ):
            with (
                self.subTest(engine=expected),
                patch.object(region_review, "recognize", side_effect=[vision]),
                patch.object(region_review, "rapid_text", side_effect=[rapid]),
            ):
                if not expected:
                    with self.assertRaises(ValueError):
                        self.read("darwin")
                else:
                    result = self.read("darwin")
                    self.assertEqual(
                        result,
                        {
                            "readings": [
                                {
                                    "engine": expected,
                                    "text": "52347",
                                    "numbers": ["52347"],
                                }
                            ],
                            "numbersDiffer": False,
                        },
                    )

    def test_failed_crop_write_cleans_temporary_files(self):
        with (
            patch.object(Image.Image, "save", side_effect=OSError("disk full")),
            self.assertRaises(OSError),
        ):
            self.read("darwin")


class RegionAPITests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.job = {"done": True, "items": [{"ok": True}, {"ok": False}]}
        self.enterContext(patch.object(server, "root", self.root))
        self.enterContext(patch.object(server, "jobs", {"demo": self.job}))
        self.enterContext(
            patch.object(server.recoveries, "list_saved", return_value=[])
        )
        self.client = self.enterContext(TestClient(server.app, base_url=BASE))
        self.asset = self.root / "demo/export/1/assets/1.png"
        self.preview = self.root / "demo/preview/1/2.jpg"
        for path in (self.asset, self.preview):
            path.parent.mkdir(parents=True)
            Image.new("RGB", (240, 180), "white").save(path)
        self.data = {"path": "assets/1.png", "rect": FULL}

    def post(self, data, url=URL):
        return self.client.post(url, headers=HEADERS, json=data)

    def test_asset_and_preview_are_read_only_and_scoped_to_one_job(self):
        result = {
            "readings": [{"engine": "RapidOCR", "text": "hello", "numbers": []}],
            "numbersDiffer": False,
        }
        for rel, path in (
            ("assets/1.png", self.asset),
            ("preview/2.jpg", self.preview),
        ):
            with (
                self.subTest(path=rel),
                patch.object(server, "read_region", return_value=result) as read,
            ):
                response = self.post({"path": rel, "rect": FULL})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), result)
                self.assertEqual(response.headers["cache-control"], "no-store")
                read.assert_called_once_with(path, FULL, self.root)
                self.assertEqual(self.job["readers"], 0)

    def test_conflict_is_returned_without_replacing_the_document(self):
        output = self.asset.parents[1]
        document = output / "document.md"
        document.write_bytes(b"Invoice 123.45")
        before = self.asset.read_bytes()
        with (
            patch.object(region_review, "sys", SimpleNamespace(platform="darwin")),
            patch.object(region_review, "recognize", return_value="Invoice 123.45"),
            patch.object(region_review, "rapid_text", return_value="Invoice 12345"),
        ):
            result = self.post(self.data).raise_for_status().json()
        self.assertTrue(result["numbersDiffer"])
        self.assertEqual(
            [r["numbers"] for r in result["readings"]], [["123.45"], ["12345"]]
        )
        self.assertEqual(document.read_bytes(), b"Invoice 123.45")
        self.assertEqual(self.asset.read_bytes(), before)
        self.assertEqual(list(self.root.iterdir()), [self.root / "demo"])

    def test_no_provider_fields_or_credential_input(self):
        with patch.object(server, "read_region") as read:
            self.assertEqual(self.client.post(URL, json=self.data).status_code, 403)
            self.assertEqual(
                self.client.post(
                    URL,
                    headers={**HEADERS, "Origin": "https://example.invalid"},
                    json=self.data,
                ).status_code,
                403,
            )
            for payload in (
                None,
                [],
                {},
                {**self.data, "key": "unused"},
                {**self.data, "provider": "openai"},
                {**self.data, "path": "x" * 2100},
            ):
                self.assertEqual(self.post(payload).status_code, 400)
            read.assert_not_called()

    def test_rejects_invalid_paths_cross_document_and_preview_access(self):
        other = self.root / "demo/export/2/assets/1.png"
        other.parent.mkdir(parents=True)
        other.write_bytes(self.asset.read_bytes())
        with patch.object(server, "read_region") as read:
            for path in (
                "../2/assets/1.png",
                "assets/../../2/assets/1.png",
                "preview/../../2/2.jpg",
                "preview/1.png",
                "assets\\1.png",
                "report.json",
                "assets/2.png",
                str(other),
                None,
            ):
                with self.subTest(path=path):
                    response = self.post({**self.data, "path": path})
                    self.assertEqual(response.status_code, 400)
                    self.assertEqual(response.json(), {"detail": "ocrFailed"})
            read.assert_not_called()

    def test_rejects_linked_files_and_linked_directories(self):
        other = self.root / "outside"
        other.mkdir()
        (other / "1.png").write_bytes(self.asset.read_bytes())
        link = self.asset.parent / "2.png"
        linked_folder = self.preview.parent / "assets"
        try:
            link.symlink_to(other / "1.png")
            linked_folder.symlink_to(other, target_is_directory=True)
        except (NotImplementedError, OSError):
            self.skipTest("Creating symlinks unavailable on this host")
        with patch.object(server, "read_region") as read:
            self.assertEqual(
                self.post({**self.data, "path": "assets/2.png"}).status_code, 400
            )
            self.asset.parent.rename(self.asset.parent.with_name("original"))
            linked_folder.rename(self.asset.parent)
            self.assertEqual(self.post(self.data).status_code, 400)
            read.assert_not_called()

    def test_missing_unfinished_and_failed_items(self):
        with patch.object(server, "read_region") as read:
            for url in (
                URL.replace("demo", "missing"),
                URL.replace("/1/", "/0/"),
                URL.replace("/1/", "/2/"),
                URL.replace("/1/", "/3/"),
            ):
                self.assertEqual(self.post(self.data, url).status_code, 404)
            self.job["done"] = False
            self.assertEqual(self.post(self.data).status_code, 409)
            self.job["deleting"] = True
            self.assertEqual(self.post(self.data).status_code, 404)
            read.assert_not_called()

    def test_failed_engines_are_redacted_and_release_files(self):
        with (
            patch.object(
                region_review, "recognize", side_effect=OSError("private path")
            ),
            patch.object(
                region_review, "rapid_text", side_effect=RuntimeError("private text")
            ),
        ):
            response = self.post(self.data)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"detail": "ocrFailed"})
        self.assertEqual(self.job["readers"], 0)
        self.assertEqual(list(self.root.iterdir()), [self.root / "demo"])

    def test_delete_waits_for_in_progress_region_read(self):
        started, proceed = threading.Event(), threading.Event()

        def read(path, *args):
            started.set()
            if not proceed.wait(5):
                raise AssertionError("test timeout")
            return {"size": path.stat().st_size}

        async def exercise():
            self.job["task"] = asyncio.create_task(asyncio.sleep(0))
            await self.job["task"]
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=server.app),
                base_url=BASE,
                headers=HEADERS,
            ) as client:
                pending = asyncio.create_task(client.post(URL, json=self.data))
                try:
                    self.assertTrue(await asyncio.to_thread(started.wait, 3))
                    self.assertEqual(self.job["readers"], 1)
                    deletion = asyncio.create_task(server.delete("demo"))
                    await asyncio.sleep(0)
                    self.assertFalse(deletion.done())
                    self.assertTrue(self.asset.is_file())
                finally:
                    proceed.set()
                result, deleted = await asyncio.wait_for(
                    asyncio.gather(pending, deletion), 5
                )
                self.assertEqual(result.status_code, 200)
                self.assertTrue(deleted["deleted"])
                self.assertFalse(self.asset.exists())

        with patch.object(server, "read_region", side_effect=read):
            asyncio.run(exercise())
