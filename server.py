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
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image

from provider import diagnose, list_models, recognize

PORT = int(os.environ.get("DOCUMIND_PORT", "8765"))
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
work = tempfile.TemporaryDirectory(prefix="documind-")
root = Path(work.name)
jobs = {}
slots = asyncio.Semaphore(2)
MB = 1024**2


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
        "build": os.environ.get("DOCUMIND_BUILD", ""),
        "engine": "RapidOCR" if sys.platform == "win32" else "Apple Vision",
    }


@app.get("/api/history")
async def history():
    return [snapshot(j, v) for j, v in reversed(jobs.items())]


def snapshot(j, job):
    result = {"id": j, "items": job["items"], "done": job["done"]}
    if job.get("error"):
        result["error"] = job["error"]
    return result


@app.post("/api/models")
async def models(req: Request):
    try:
        if int(req.headers["content-length"]) <= 16384:
            cfg = await req.json()
            async with slots:
                return await asyncio.to_thread(list_models, cfg)
    except (ValueError, RecursionError):
        pass
    return {"models": [], "error": "listFailed"}


@app.post("/api/test")
async def test(req: Request):
    try:
        cfg = await req.json()
        async with slots:
            with tempfile.TemporaryDirectory() as d:
                error = await asyncio.to_thread(diagnose, cfg, Path(d) / "test.png")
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


@app.put("/api/jobs/{j}/{number}/document.md")
async def edit_document(j: str, number: int, req: Request):
    data = await req.json()
    text = data.get("text")
    if not isinstance(text, str) or len(text.encode()) > 10 * MB:
        raise HTTPException(400, "saveError")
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
    if data.get("revision") != report.get("revision", 0):
        raise HTTPException(409, "editConflict")
    report["revision"] += 1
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


async def run(j, cfg):
    folder = root / j
    job = jobs[j]
    try:
        async with slots:
            for i, item in enumerate(job["items"]):
                src = folder / str(i)
                out = folder / "export" / str(i + 1)
                out.mkdir(parents=True)
                item["status"] = "正在解析"
                proc = None
                try:
                    async with asyncio.timeout(360):
                        proc = await asyncio.create_subprocess_exec(
                            sys.executable,
                            "convert.py",
                            str(next(src.iterdir())),
                            str(out),
                            stdin=-1,
                            stdout=-1,
                            stderr=-3,
                            start_new_session=sys.platform != "win32",
                            creationflags=0x08000000 if sys.platform == "win32" else 0,
                        )
                        proc.stdin.write(
                            json.dumps(dict(cfg, name=item["name"])).encode()
                        )
                        proc.stdin.close()
                        async for line in proc.stdout:
                            item["status"] = line.decode().strip()
                        if await proc.wait():
                            raise ValueError()
                        r = json.loads((out / "report.json").read_text())
                        item.update(
                            status="已完成",
                            warnings=len(r["warnings"]),
                            ok=True,
                            includeImages=r.get("includeImages", True),
                        )
                except Exception:  # noqa: BLE001 - isolate file failures within a batch
                    item.update(status="转换失败，请检查加密、页数或文件内容", ok=False)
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
                    shutil.rmtree(src, ignore_errors=True)
            pack(folder, job["items"])
    except (OSError, ValueError, RuntimeError, zipfile.LargeZipFile):
        job["error"] = "打包失败，请检查磁盘空间"
    finally:
        cfg.clear()
        job["done"] = True


@app.post("/api/jobs")
async def create(req: Request):
    if len(jobs) >= 15:
        raise HTTPException(429, "任务过多，请先清理或重启服务")
    j = uuid.uuid4().hex
    folder = root / j
    items = []
    try:
        async with req.form(max_files=20, max_fields=2) as form:
            cfg = json.loads(form["config"])
            files = form.getlist("files")
            if sum(f.size for f in files) > 100 * MB:
                raise HTTPException(400, "每次最多 20 个文件，总计 100 MB")
            for i, f in enumerate(files):
                name, _ = await stage(f, folder / str(i))
                items.append({"name": name, "status": "等待中", "folder": str(i + 1)})
            if not items:
                raise ValueError()
    except asyncio.CancelledError:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    except Exception as e:
        shutil.rmtree(folder, ignore_errors=True)
        if isinstance(e, HTTPException):
            raise
        raise HTTPException(400, "文件格式、大小或内容不符合要求，请检查后重试")
    jobs[j] = {"items": items, "done": False}
    jobs[j]["task"] = asyncio.create_task(run(j, cfg))
    return {"id": j}


def get(j):
    if j not in jobs:
        raise HTTPException(404)
    return jobs[j]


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
    task = get(j)["task"]
    # Concurrent tabs may cancel the same job. Do not interrupt a second
    # time while the worker is being terminated and its files cleaned up.
    if not task.cancelling():
        task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    if j in jobs:
        shutil.rmtree(root / j)
        del jobs[j]
    return {"deleted": True}


ASSET = r"assets/(?:page-)?\d+\.(?:png|jpe?g|webp|gif|bmp|tiff)"


# Mirror portable.ts for inline destinations with optional titles.
ASSET_LINK = re.compile(
    rf"""\]\(\s*(?:<(?:\./)?({ASSET})>|(?:\./)?({ASSET}))(?=\s*\)|\s+["'(])"""
)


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
