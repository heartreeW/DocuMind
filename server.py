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

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image

from provider import probe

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
        h.get("host") not in ("127.0.0.1:8765", "localhost:8765")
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
        "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'"
    )
    return res


@app.get("/api/health")
def health():
    return {
        "online": True,
        "engine": "RapidOCR" if sys.platform == "win32" else "Apple Vision",
    }


@app.get("/api/history")
async def history():
    return [
        dict(id=j, items=v["items"], done=v["done"]) for j, v in reversed(jobs.items())
    ]


@app.post("/api/test")
async def test(req: Request):
    try:
        cfg = await req.json()
        async with slots:
            with tempfile.TemporaryDirectory() as d:
                return dict(
                    ok=await asyncio.to_thread(probe, cfg, Path(d) / "test.png")
                )
    except Exception:
        return dict(ok=False)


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
                            status="已完成", warnings=len(r["warnings"]), ok=True
                        )
                except Exception:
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
            dump(
                folder / "export/manifest.json",
                [
                    dict(i, status="completed" if i["ok"] else "failed")
                    for i in job["items"]
                ],
            )
            with zipfile.ZipFile(folder / "DocuMind.zip", "w") as z:
                for p in (folder / "export").rglob("*"):
                    if p.is_file():
                        z.write(p, p.relative_to(folder / "export"))
    except Exception:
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
            if cfg["ocr"] and cfg["provider"] != "local":
                async with slots:
                    with tempfile.TemporaryDirectory() as d:
                        try:
                            ok = await asyncio.to_thread(
                                probe, cfg, Path(d) / "test.png"
                            )
                        except Exception:
                            ok = False
                        if not ok:
                            raise HTTPException(
                                400, "视觉测试失败，请检查密钥、模型和网络"
                            )
            for i, f in enumerate(form.getlist("files")):
                name = Path(f.filename).name
                ext = Path(name).suffix.lower()
                if (
                    not re.fullmatch(r"\.(pdf|pptx|docx|xlsx|jpe?g|png|webp)", ext)
                    or not 0 < f.size <= 30 * MB
                ):
                    raise ValueError()
                p = folder / str(i) / ("source" + ext)
                p.parent.mkdir(parents=True)
                p.write_bytes(await f.read())
                check(p)
                items.append(dict(name=name, status="等待中", folder=str(i + 1)))
            if not items:
                raise ValueError()
    except Exception as e:
        shutil.rmtree(folder, ignore_errors=True)
        if isinstance(e, HTTPException):
            raise
        raise HTTPException(400, "文件格式、大小或内容不符合要求，请检查后重试")
    jobs[j] = dict(items=items, done=False)
    jobs[j]["task"] = asyncio.create_task(run(j, cfg))
    return dict(id=j)


def get(j):
    if j not in jobs:
        raise HTTPException(404)
    return jobs[j]


@app.get("/api/jobs/{j}")
async def events(j: str):
    job = get(j)

    async def stream():
        while True:
            done = job["done"]
            yield (
                "data: "
                + json.dumps({k: v for k, v in job.items() if k != "task"})
                + "\n\n"
            )
            if done:
                return
            await asyncio.sleep(0.3)

    return StreamingResponse(stream(), media_type="text/event-stream")


@app.delete("/api/jobs/{j}")
async def delete(j: str):
    task = get(j)["task"]
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    shutil.rmtree(root / j)
    del jobs[j]
    return {"deleted": True}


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
        return FileResponse(root / j / file, filename=file)
    if not re.fullmatch(
        r"\d+/(document\.md|report\.json|assets/\d+\.(png|jpeg|webp|gif|bmp|tiff))",
        file,
    ):
        raise HTTPException(404)
    p = root / j / "export" / file
    if not p.is_file():
        raise HTTPException(404)
    return FileResponse(p)


app.mount("/", StaticFiles(directory=Path(__file__).parent / "dist", html=True))
