import asyncio
import json
import os
import re
import shutil
import signal
import sys
import tempfile
import uuid
import zipfile
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image

import recoveries
import vault
from checkpoints import page_selection
from provider import diagnose, list_models, recognize
from region_review import read_region
from update_check import router as update_router

PORT = int(os.environ.get("DOCUMIND_PORT", "8765"))


@asynccontextmanager
async def lifespan(_app):
    # Housekeeping runs on launch or access, with no background service.
    with suppress(OSError, ValueError):
        await asyncio.to_thread(recoveries.list_saved)
    try:
        yield
    finally:
        # Let workers finish their current writes before releasing leases. A
        # cancelled conversion has no terminal success and retains its recovery.
        pending = [
            j["task"] for j in jobs.values() if "record" in j and not j["task"].done()
        ]
        for task in pending:
            task.cancel()
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        for job in jobs.values():
            if record := job.pop("record", None):
                record.close()


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.include_router(update_router)
work = tempfile.TemporaryDirectory(prefix="documind-")
root = Path(work.name)
jobs = {}
slots = asyncio.Semaphore(2)
MB = 1024**2


class JobFiles:
    """Keep job files alive through the last byte, including lazy PDF previews."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        match = (
            scope["type"] == "http"
            and (
                scope["method"] in ("GET", "HEAD", "PUT")
                or (scope["method"] == "POST" and scope["path"].endswith("/region-ocr"))
            )
            and re.fullmatch(r"/api/jobs/([^/]+)/(?!status$).+", scope["path"])
        )
        job = jobs.get(match[1]) if match else None
        if not job:
            await self.app(scope, receive, send)
            return
        if job.get("deleting"):
            await Response(status_code=404)(scope, receive, send)
            return
        # The HTTP middleware above the router returns before FileResponse
        # opens its file. The ASGI call itself includes opening and streaming.
        drained = job.setdefault("drained", asyncio.Event())
        drained.clear()
        job["readers"] = job.get("readers", 0) + 1
        try:
            await self.app(scope, receive, send)
        finally:
            job["readers"] -= 1
            if not job["readers"]:
                drained.set()


app.add_middleware(JobFiles)


@app.middleware("http")
async def guard(req: Request, next_call):
    h = req.headers
    if (
        h.get("host") not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}")
        or h.get("origin", "http://" + h["host"]) != "http://" + h["host"]
    ):
        return Response(status_code=403)
    if req.method != "GET" and (
        h.get("x-documind") != "1"
        or not h.get("content-length", "0" if req.method == "DELETE" else "").isdigit()
        or int(h.get("content-length", "0")) > 101 * MB
        or "transfer-encoding" in h
    ):
        return Response(status_code=403)
    res = await next_call(req)
    res.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    res.headers["Cache-Control"] = "no-store"
    res.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'"
    )
    return res


@app.get("/api/health")
def health():
    return {
        "online": True,
        "vault": vault.available(),
        "build": os.environ.get("DOCUMIND_BUILD", ""),
        "engine": "RapidOCR" if sys.platform == "win32" else "Apple Vision",
    }


@app.get("/api/history")
async def history():
    previous = []
    with suppress(OSError, ValueError):
        previous = await asyncio.to_thread(recoveries.list_saved)
    return [snapshot(j, v) for j, v in reversed(jobs.items())] + [
        r for r in previous if r["id"] not in jobs
    ]


def snapshot(j, job):
    result = {"id": j, "items": job["items"], "done": job["done"]}
    for flag in ("canPause", "pausing", "paused", "canResume"):
        if job.get(flag):
            result[flag] = True
    if "record" in job:
        result["saved"] = True
    if job.get("error"):
        result["error"] = job["error"]
    return result


@app.post("/api/credentials/{action}")
async def credentials(action: str, req: Request):
    # A browser can explicitly save, select or remove a credential. It can
    # never read it back, even as a masked value.
    if (
        action not in ("save", "select", "forget")
        or int(req.headers["content-length"]) > 16384
    ):
        raise HTTPException(400, "vaultError")
    try:
        cfg = await req.json()
        async with slots:
            if action == "select":
                return {"saved": await asyncio.to_thread(vault.saved, cfg)}
            await asyncio.to_thread(
                vault.save if action == "save" else vault.forget, cfg
            )
            return {"saved": action == "save"}
    except (ValueError, RecursionError):
        raise HTTPException(400, "vaultError") from None


async def connection(cfg):
    if not isinstance(cfg, dict):
        raise HTTPException(400, "vaultError")
    if "useSaved" not in cfg:
        return cfg
    try:
        return await asyncio.to_thread(vault.resolve, cfg)
    except vault.VaultError:
        raise HTTPException(400, "vaultError") from None


@app.post("/api/models")
async def models(req: Request):
    try:
        if int(req.headers["content-length"]) <= 16384:
            cfg = await req.json()
            async with slots:
                return await asyncio.to_thread(list_models, await connection(cfg))
    except (ValueError, RecursionError):
        pass
    return {"models": [], "error": "listFailed"}


@app.post("/api/test")
async def test(req: Request):
    try:
        cfg = await req.json()
        async with slots:
            with tempfile.TemporaryDirectory() as d:
                error = await asyncio.to_thread(
                    diagnose, await connection(cfg), Path(d) / "test.png"
                )
                return {"ok": not error, "error": error}
    except (ValueError, AttributeError, TypeError, OSError):
        return {"ok": False}


def check(p):
    ext = p.suffix
    office = {
        ".xlsx": "xl/workbook.xml",
        ".pptx": "ppt/presentation.xml",
        ".docx": "word/document.xml",
    }
    if ext in office:
        with zipfile.ZipFile(p) as z:
            if (
                len(z.filelist) > 4000
                or sum(i.file_size for i in z.filelist) > 180 * MB
                or office[ext] not in z.namelist()
            ):
                raise ValueError()
    elif ext == ".pdf":
        with p.open("rb") as f:
            if f.read(5) != b"%PDF-":
                raise ValueError()
    else:
        with Image.open(p) as im:
            if (
                im.width * im.height > 24000000
                or ext not in (".jpg", ".jpeg", ".webp", ".png")
                or im.format not in ("JPEG", "PNG", "WEBP")
            ):
                raise ValueError()
            im.verify()


def dump(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2))


async def stage(f, folder):
    name = Path(f.filename).name
    ext = Path(name).suffix.lower()
    if (
        not re.fullmatch(r"\.(pdf|pptx|docx|xlsx|jpe?g|png|webp)", ext)
        or not 0 < f.size <= 30 * MB
    ):
        raise ValueError()
    p = folder / ("source" + ext)
    folder.mkdir(parents=True, exist_ok=True)
    # UploadFile may already have spooled a large upload to disk. Avoid
    # allocating another buffer the size of the whole document.
    with p.open("wb") as output:
        while chunk := await f.read(MB):
            output.write(chunk)
    check(p)
    return name, p


@app.post("/api/note-ocr")
async def note_ocr(req: Request):
    """Process only the selected picture, locally, without creating a job."""
    try:
        async with req.form(max_files=1, max_fields=0) as form, slots:
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                _, path = await stage(form["file"], Path(tmp) / "source")
                if path.suffix not in {".jpeg", ".png", ".jpg", ".webp"}:
                    raise ValueError()
                text = await asyncio.to_thread(recognize, {"provider": "local"}, path)
                return {"text": text}
    except Exception:  # noqa: BLE001 - do not expose OCR and file parser errors
        raise HTTPException(400, "ocrFailed")


@app.post("/api/inspect")
async def inspect_upload(req: Request):
    try:
        async with req.form(max_files=1, max_fields=0) as form, slots:
            with tempfile.TemporaryDirectory(dir=root) as d:
                folder = Path(d)
                _, src = await stage(form["file"], folder)
                out = folder / "inventory.json"
                proc = await asyncio.create_subprocess_exec(
                    sys.executable,
                    "inspection.py",
                    str(src),
                    str(out),
                    stdout=-3,
                    stderr=-3,
                    creationflags=0x08000000 if sys.platform == "win32" else 0,
                )
                try:
                    if await asyncio.wait_for(proc.wait(), 30):
                        raise ValueError()
                    return json.loads(out.read_text())
                finally:
                    if proc.returncode is None:
                        proc.kill()
                        await proc.wait()
    except Exception:  # noqa: BLE001 - hide parser details from responses
        raise HTTPException(400, "文件格式、大小或内容不符合要求，请检查后重试")


def pack(folder, items, overrides=None):
    export = folder / "export"
    manifest = [dict(i, status="completed" if i["ok"] else "failed") for i in items]
    updates = dict(overrides or {})
    updates[export / "manifest.json"] = json.dumps(
        manifest, ensure_ascii=False, indent=2
    ).encode()
    # Build the download before changing the visible document. Roll back if
    # another process (e.g. a Windows download) holds a file open.
    with tempfile.TemporaryDirectory(dir=folder) as d:
        tmp = Path(d)
        bundle = tmp / "bundle.zip"
        with zipfile.ZipFile(bundle, "w") as z:
            excluded = {
                export / i["folder"] / "assets"
                for i in items
                if i.get("includeImages") is False
            }
            for path in export.rglob("*"):
                if path.parent in excluded:
                    continue
                if path.is_file() and path not in updates:
                    z.write(path, path.relative_to(export))
            for path, body in updates.items():
                z.writestr(str(path.relative_to(export).as_posix()), body)
        previous = {}
        try:
            for n, (path, body) in enumerate(updates.items()):
                staged = tmp / str(n)
                staged.write_bytes(body)
                prev = path.read_bytes() if path.exists() else None
                staged.replace(path)
                previous[path] = prev
            bundle.replace(folder / "DocuMind.zip")
        except OSError:
            for path, prev in previous.items():
                if prev is not None:
                    path.write_bytes(prev)
                else:
                    path.unlink(missing_ok=True)
            raise


def review_files(j, number):
    job = get(j)
    if (
        not job["done"]
        or not 1 <= number <= len(job["items"])
        or not job["items"][number - 1].get("ok")
    ):
        raise HTTPException(409, "saveError")
    folder = root / j
    out = folder / "export" / str(number)
    report = json.loads((out / "report.json").read_text(encoding="utf8"))
    return job, out, report


@app.get("/api/jobs/{j}/{number}/review.json")
async def review_snapshot(j: str, number: int):
    # Like the commit below, do not yield between reads. A concurrent save
    # must never pair old Markdown with a newer revision.
    _, out, report = review_files(j, number)
    return {"text": (out / "document.md").read_text(encoding="utf8"), "report": report}


def validate_pending(report, text, pending):
    """Only keep unresolved original spans, in source order, in UTF-16 units."""
    if not isinstance(pending, list) or len(pending) > 5000:
        raise HTTPException(400, "saveError")
    if not pending:
        return
    words = {
        offset: check["text"].encode("utf-16-le")
        for image in report.get("images", [])
        for check in image.get("checks", [])
        for offset in check.get("offsets", [])
    }
    allowed = (
        {origin for origin, _ in report.get("reviewPending", [])}
        if report.get("revision")
        else words.keys()
    )
    body = text.encode("utf-16-le")
    prev, end = -1, 0
    for pair in pending:
        if (
            not isinstance(pair, list)
            or len(pair) != 2
            or any(type(i) is not int for i in pair)
        ):
            raise HTTPException(400, "saveError")
        origin, at = pair
        word = words.get(origin)
        if (
            origin <= prev
            or origin not in allowed
            or not word
            or at < end
            or not body.startswith(word, 2 * at)
        ):
            raise HTTPException(400, "saveError")
        prev, end = origin, at + len(word) // 2


@app.put("/api/jobs/{j}/{number}/document.md")
async def edit_document(j: str, number: int, req: Request):
    try:
        data = await req.json()
        text = data.get("text") if isinstance(data, dict) else None
        if not isinstance(text, str) or len(text.encode()) > 10 * MB:
            raise ValueError
    except ValueError:
        raise HTTPException(400, "saveError") from None
    job, out, report = review_files(j, number)
    folder = root / j
    revision = data.get("revision")
    if type(revision) is not int or revision != report.get("revision", 0):
        raise HTTPException(409, "editConflict")
    if "reviewPending" in data:
        text = text.replace("\r\n", "\n").replace("\r", "\n")
        validate_pending(report, text, data["reviewPending"])
        report["reviewPending"] = data["reviewPending"]
    else:
        report.pop("reviewPending", None)
    report["revision"] = revision + 1
    items = [i.copy() for i in job["items"]]
    items[number - 1]["revision"] = report["revision"]
    try:
        pack(
            folder,
            items,
            {
                out / "document.md": text.encode(),
                out / "report.json": json.dumps(
                    report, ensure_ascii=False, indent=2
                ).encode(),
            },
        )
    except OSError:
        raise HTTPException(500, "saveError")
    job["items"] = items
    return {"revision": report["revision"]}


# Local, single-PDF jobs have temporary checkpoints by default. Persist only
# after a per-file opt-in, never because of the user's previous selection.
def allow_resume(cfg, items):
    return (
        len(items) == 1
        and items[0]["name"].lower().endswith(".pdf")
        and (
            cfg.get("provider") == "local"
            or cfg.get("mode") in ("auto", "faithful", "offline")
        )
    )


def start_job(j, items, cfg, record=None):
    job = {"items": items, "done": False}
    if record:
        job["record"] = record
    if allow_resume(cfg, items):
        job["canPause"] = True
        (root / j / "0" / "resume").mkdir(exist_ok=True)
    jobs[j] = job
    job["task"] = asyncio.create_task(run(j, cfg))
    return job


async def run(j, cfg):
    folder = root / j
    job = jobs[j]
    try:
        ranges = cfg.pop("pageRanges", None)
        async with slots:
            for i, item in enumerate(job["items"]):
                src = folder / str(i)
                out = folder / "export" / str(i + 1)
                out.mkdir(parents=True)
                item["status"] = "正在解析"
                record = job.get("record")
                checkpoint = record.cache if record else src / "resume"
                keep = False
                proc = None
                try:
                    async with asyncio.timeout(360):
                        proc = await asyncio.create_subprocess_exec(
                            sys.executable,
                            "convert.py",
                            str(next(src.glob("source.*"))),
                            str(out),
                            stdin=-1,
                            stdout=-1,
                            stderr=-3,
                            env=dict(
                                os.environ,
                                DOCUMIND_OCR_CACHE=str(checkpoint) if record else "",
                            ),
                            start_new_session=sys.platform != "win32",
                            creationflags=0x08000000 if sys.platform == "win32" else 0,
                        )
                        proc.stdin.write(
                            json.dumps(
                                dict(
                                    cfg,
                                    name=item["name"],
                                    pageNumbers=ranges[i] if ranges else None,
                                )
                            ).encode()
                        )
                        proc.stdin.close()
                        async for line in proc.stdout:
                            item["status"] = line.decode().strip()
                        code = await proc.wait()
                        if code == 75 and job.get("pausing"):
                            item.update(
                                status="pdfPaused",
                                ok=False,
                                cachedPages=len(
                                    {f.parent for f in checkpoint.glob("*/*.json")}
                                ),
                            )
                            job["paused"] = keep = True
                            shutil.rmtree(out, ignore_errors=True)
                            return
                        if code:
                            raise ValueError()
                        r = json.loads((out / "report.json").read_text())
                        item.update(
                            status="已完成",
                            warnings=len(r["warnings"]),
                            ok=True,
                            includeImages=r.get("includeImages", True),
                        )
                        if checkpoint.is_dir():
                            failed = sorted(
                                {
                                    im["page"]
                                    for im in r["images"]
                                    if im.get("localError") and im.get("page")
                                }
                            )
                            if failed:
                                item["failedPages"] = failed
                                keep = True
                except Exception:  # noqa: BLE001 - isolate file failures within a batch
                    keep = checkpoint.is_dir() and any(checkpoint.glob("*/*.json"))
                    item.update(
                        status="pageRangeError"
                        if item.get("status") == "pageRangeError"
                        else "转换失败，请检查加密、页数或文件内容",
                        ok=False,
                    )
                    shutil.rmtree(out)
                    out.mkdir()
                    dump(out / "report.json", dict(item, status="failed"))
                finally:
                    if proc and proc.returncode is None:
                        if sys.platform == "win32":
                            proc.kill()
                        else:
                            os.killpg(proc.pid, signal.SIGKILL)
                        await proc.wait()
                    if keep:
                        # Recreate native text and previews on resume so table joins and
                        # document-wide labels stay consistent, even across a pause.
                        job["canResume"] = True
                        job["options"] = {
                            k: v
                            for k, v in cfg.items()
                            if k
                            in (
                                "mode",
                                "lang",
                                "labelLanguage",
                                "includeImages",
                                "structure",
                                "joinTables",
                                "ocrLabel",
                                "includeAnalysis",
                                "qualityNotes",
                                "native",
                                "extract",
                                "ocr",
                                "vision",
                            )
                            and type(v) in (int, str, bool)
                        }
                        job["options"].update(provider="local", pageRanges=ranges)
                        for temp in src.iterdir():
                            if temp.is_file() and temp.name != "source.pdf":
                                temp.unlink(missing_ok=True)
                    else:
                        shutil.rmtree(src, ignore_errors=True)
            pack(folder, job["items"])
            if "record" in job and not job.get("canResume"):
                try:
                    job.pop("record").remove()
                except OSError:
                    job["error"] = "recoverCleanup"
    except (OSError, ValueError, RuntimeError, zipfile.LargeZipFile):
        job["error"] = "打包失败，请检查磁盘空间"
    finally:
        cfg.clear()
        job.pop("canPause", None)
        job.pop("pausing", None)
        job["done"] = True


@app.post("/api/jobs")
async def create(req: Request):
    if len(jobs) >= 15:
        raise HTTPException(429, "任务过多，请先清理或重启服务")
    j = uuid.uuid4().hex
    folder = root / j
    items = []
    record = None
    try:
        async with req.form(max_files=20, max_fields=2) as form:
            cfg = json.loads(form["config"])
            files = form.getlist("files")
            ranges = cfg.get("pageRanges")
            if ranges is not None:
                if not isinstance(ranges, list) or len(ranges) != len(files):
                    raise HTTPException(400, "pageRangeError")
                for f, nums in zip(files, ranges):
                    if nums is not None:
                        if not isinstance(
                            nums, list
                        ) or not f.filename.lower().endswith(".pdf"):
                            raise HTTPException(400, "pageRangeError")
                        try:
                            page_selection(nums)
                        except ValueError:
                            raise HTTPException(400, "pageRangeError")
            if sum(f.size for f in files) > 100 * MB:
                raise HTTPException(400, "每次最多 20 个文件，总计 100 MB")
            for i, f in enumerate(files):
                name, _ = await stage(f, folder / str(i))
                items.append({"name": name, "status": "等待中", "folder": str(i + 1)})
            if not items:
                raise ValueError()
            if cfg.pop("saveProgress", False) is True:
                if not allow_resume(cfg, items) or cfg.get("vision"):
                    raise HTTPException(400, "recoverLocalOnly")
                try:
                    record = recoveries.create(
                        j, folder / "0" / "source.pdf", items[0]["name"], cfg
                    )
                except (OSError, ValueError, TypeError):
                    raise HTTPException(400, "recoverSaveError") from None
            if (
                cfg.get("mode") in ("auto", "offline", "faithful")
                or cfg.get("provider") == "local"
            ):
                cfg.pop("useSaved", None)
                cfg["key"] = ""
            else:
                cfg = await connection(cfg)
        start_job(j, items, cfg, record)
    except (asyncio.CancelledError, Exception) as e:
        if record:
            record.remove()
        shutil.rmtree(folder, ignore_errors=True)
        if isinstance(e, asyncio.CancelledError):
            raise
        if isinstance(e, HTTPException):
            raise
        raise HTTPException(400, "文件格式、大小或内容不符合要求，请检查后重试")
    return {"id": j}


def get(j):
    if j not in jobs:
        raise HTTPException(404)
    return jobs[j]


@app.post("/api/jobs/{j}/pause")
async def pause(j: str):
    job = get(j)
    if not job.get("canPause") or job["task"].cancelling():
        raise HTTPException(409, "jobMissing")
    (root / j / "0" / "resume" / "pause").touch()
    job["pausing"] = True
    return {"ok": True}


def claim(j):
    try:
        return recoveries.SavedPDF(j)
    except FileNotFoundError:
        raise HTTPException(404, "jobMissing") from None
    except (OSError, ValueError):
        raise HTTPException(409, "recoverBusy") from None


def restore_saved(j):
    if len(jobs) >= 15:
        raise HTTPException(429, "任务过多，请先清理或重启服务")
    record = claim(j)
    # The worker will still validate the PDF and the page selection. No
    # credentials, remote endpoint or file path come from the saved options.
    try:
        name, cfg = record.restore(root / j / "0")
        items = [{"name": name, "status": "等待中", "folder": "1"}]
        return snapshot(j, start_job(j, items, cfg, record))
    except (OSError, TypeError, ValueError, RecursionError):
        record.close()
        shutil.rmtree(root / j, ignore_errors=True)
        raise HTTPException(409, "recoverCorrupt") from None


@app.post("/api/jobs/{j}/resume")
async def resume(j: str):
    if j not in jobs:
        return restore_saved(j)
    old = get(j)
    if not old["done"] or not old.get("canResume") or old.get("deleting"):
        raise HTTPException(409, "jobMissing")
    # Preserve the earlier result and any manual corrections during a retry.
    new_id = uuid.uuid4().hex if old["items"][0].get("ok") else j
    src = root / j / "0"
    if new_id != j:
        if len(jobs) >= 15:
            raise HTTPException(429, "任务过多，请先清理或重启服务")
        (root / new_id).mkdir()
        src = src.rename(root / new_id / "0")
    else:
        for sub in ("export", "preview"):
            shutil.rmtree(root / j / sub, ignore_errors=True)
        (root / j / "DocuMind.zip").unlink(missing_ok=True)
    (src / "resume" / "pause").unlink(missing_ok=True)
    old.pop("canResume")
    items = [{"name": old["items"][0]["name"], "status": "等待中", "folder": "1"}]
    return snapshot(
        new_id, start_job(new_id, items, old.pop("options"), old.pop("record", None))
    )


@app.get("/api/jobs/{j}/status")
async def job_status(j: str):
    """Read a single snapshot after a progress stream interruption."""
    return snapshot(j, get(j))


@app.get("/api/jobs/{j}")
async def events(j: str):
    job = get(j)

    async def stream():
        while True:
            done = job["done"]
            yield "data: " + json.dumps(snapshot(j, job)) + "\n\n"
            if done:
                return
            await asyncio.sleep(0.3)

    return StreamingResponse(stream(), media_type="text/event-stream")


@app.delete("/api/jobs/{j}")
async def delete(j: str):
    if j not in jobs:
        if not re.fullmatch("[a-f0-9]{32}", j):
            raise HTTPException(404)
        try:
            claim(j).remove()
        except OSError:
            raise HTTPException(409, "recoverCleanup") from None
        return {"deleted": True}
    job = get(j)
    job["deleting"] = True
    task = job["task"]
    # Concurrent tabs may cancel the same job. Do not interrupt a second
    # time while the worker is being terminated and its files cleaned up.
    if not task.cancelling():
        task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    if job.get("readers"):
        await job["drained"].wait()
    if j in jobs:
        if record := job.pop("record", None):
            try:
                record.remove()
            except OSError:
                raise HTTPException(409, "recoverCleanup") from None
        shutil.rmtree(root / j)
        del jobs[j]
    return {"deleted": True}


ASSET = r"assets/(?:page-)?\d+\.(?:png|jpe?g|webp|gif|bmp|tiff)"


# Mirror portable.ts for inline destinations with optional titles.
ASSET_LINK = re.compile(
    rf"""\]\(\s*(?:<(?:\./)?({ASSET})>|(?:\./)?({ASSET}))(?=\s*\)|\s+["'(])"""
)


@app.post("/api/jobs/{j}/{number}/region-ocr")
async def region_ocr(j: str, number: int, req: Request):
    job = get(j)
    if not job["done"] or job.get("deleting"):
        raise HTTPException(409, "ocrFailed")
    if not 1 <= number <= len(job["items"]) or not job["items"][number - 1].get("ok"):
        raise HTTPException(404, "ocrFailed")
    try:
        if int(req.headers.get("content-length", "2049")) > 2048:
            raise ValueError()
        data = await req.json()
        if not isinstance(data, dict) or set(data) != {"path", "rect"}:
            raise ValueError()
        file = data["path"]
        if re.fullmatch(ASSET, file):
            path = root / j / "export" / str(number) / file
        elif re.fullmatch(r"preview/[0-9]+\.jpg", file):
            path = root / j / "preview" / str(number) / Path(file).name
        else:
            raise ValueError()
        if not path.is_file() or path.resolve(
            strict=True
        ) != root.resolve() / path.relative_to(root):
            raise ValueError()
        async with slots:
            return await asyncio.to_thread(read_region, path, data["rect"], root)
    except (
        ValueError,
        TypeError,
        RuntimeError,
        OSError,
        Image.DecompressionBombError,
    ):
        raise HTTPException(400, "ocrFailed") from None


@app.get("/api/jobs/{j}/{number}/note.zip")
def note_archive(j: str, number: int):
    """One portable note with linked local assets and no other batch data."""
    job = get(j)
    if not job["done"]:
        raise HTTPException(409)
    if not 1 <= number <= len(job["items"]):
        raise HTTPException(404)
    item = job["items"][number - 1]
    if not item.get("ok"):
        raise HTTPException(404)
    out = root / j / "export" / str(number)
    stem = Path(item["name"]).stem
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", stem)[:60].strip(" .") or "DocuMind"
    if re.match(r"(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)", stem):
        stem = "_" + stem
    body = (out / "document.md").read_bytes()
    links = {a or b for a, b in ASSET_LINK.findall(body.decode("utf-8"))}
    stream = tempfile.SpooledTemporaryFile(max_size=4 * MB)  # noqa: SIM115 - owned by chunks until download completes
    try:
        with zipfile.ZipFile(stream, "w") as bundle:
            bundle.writestr(stem + ".md", body)
            if item.get("includeImages", True):
                for link in sorted(links):
                    if (out / link).is_file():
                        bundle.write(out / link, link)
        length = stream.tell()
        stream.seek(0)
    except Exception:
        stream.close()
        raise

    def chunks():
        with stream:
            while chunk := stream.read(256 * 1024):
                yield chunk

    return StreamingResponse(
        chunks(),
        media_type="application/zip",
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''"
            + quote(stem + ".zip"),
            "Content-Length": str(length),
        },
    )


@app.get("/api/jobs/{j}/{file:path}")
def result(j: str, file: str):
    if not get(j)["done"]:
        raise HTTPException(409)
    if re.fullmatch(r"\d+/preview/(text\.txt|\d+\.jpg)", file):
        folder, _, name = file.split("/")
        preview = root / j / "preview" / folder / name
        if not preview.is_file():
            raise HTTPException(404)
        return FileResponse(preview)
    if file == "DocuMind.zip":
        if not (root / j / file).is_file():
            raise HTTPException(409, "打包失败，请检查磁盘空间")
        return FileResponse(root / j / file, filename=file)
    if not re.fullmatch(
        r"\d+/(document\.md|report\.json|" + ASSET + r")",
        file,
    ):
        raise HTTPException(404)
    p = root / j / "export" / file
    if not p.is_file():
        raise HTTPException(404)
    return FileResponse(p)


app.mount("/", StaticFiles(directory=Path(__file__).parent / "dist", html=True))
