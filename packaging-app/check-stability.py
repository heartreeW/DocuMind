"""Exercise limits and recovery on an isolated local DocuMind server."""

import argparse
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import httpx
import pymupdf as pdf

MIB = 1024 * 1024


def sample(pages, size=0):
    with pdf.open() as doc:
        for i in range(pages):
            p = doc.new_page()
            p.insert_text((32, 64), f"Travel register {i + 1:03d}")
        if size:
            # Keep the PDF valid when testing the exact byte boundary. Use a
            # real, uncompressed RGB image and pad its final comment only.
            side = int(((size - 8192) / 3) ** 0.5)
            pix = pdf.Pixmap(pdf.csRGB, (0, 0, side, side), 0)
            pix.clear_with(180)
            p.insert_image((32, 90, 552, 610), pixmap=pix)
        data = doc.tobytes()
    if size:
        assert len(data) < size
        data += b"%" + b" " * (size - len(data) - 1)
    return data


def rss(pid):
    # A checkpoint after cleanup measures the server, not its transient workers.
    if sys.platform not in ("darwin", "linux"):
        return None
    return round(
        int(subprocess.check_output(["ps", "-o", "rss=", "-p", str(pid)])) / 1024, 2
    )


def exercise(client, pid, cycles):
    start = time.monotonic()

    def checkpoint(label):
        assert client.get("history").raise_for_status().json() == []
        assert client.get("health").raise_for_status().json()["online"]
        point = {
            "label": label,
            "seconds": round(time.monotonic() - start, 2),
            "rss_mib": rss(pid),
        }
        print(json.dumps(point), flush=True)

    def upload(*docs):
        return client.post(
            "jobs",
            files=[("files", (f"{i}.pdf", data)) for i, data in enumerate(docs)],
            data={
                "config": json.dumps(
                    {
                        "provider": "local",
                        "native": True,
                        "extract": False,
                        "ocr": False,
                        "vision": False,
                    }
                )
            },
        )

    def begin(*docs):
        return "jobs/" + upload(*docs).raise_for_status().json()["id"]

    def cleanup(url):
        client.delete(url).raise_for_status()
        assert client.get(url).status_code == 404

    def verify(url, pages):
        with client.stream("GET", url) as stream:
            stream.raise_for_status()
            for line in stream.iter_lines():
                if line.startswith("data: "):
                    state = json.loads(line[6:])
        assert state["done"] and not state.get("error"), state
        assert [i.get("ok") for i in state["items"]] == [n > 0 for n in pages], state
        with zipfile.ZipFile(
            io.BytesIO(client.get(url + "/DocuMind.zip").raise_for_status().content)
        ) as archive:
            assert archive.testzip() is None
            for number, n in enumerate(pages, 1):
                if n:
                    md = archive.read(f"{number}/document.md").decode()
                    assert md.count("Travel register ") == n
                    assert f"Travel register {n:03d}" in md
        cleanup(url)

    small = sample(1)
    large = sample(300)
    verify(begin(small), [1])
    checkpoint("warm")
    verify(begin(large, sample(301), small), [300, 0, 1])
    checkpoint("300 pages, 301 rejected, next document intact")
    verify(begin(sample(1, 30 * MIB)), [1])
    assert upload(sample(1, 30 * MIB + 1)).status_code == 400
    checkpoint("30 MiB accepted, extra byte rejected")
    quarter = sample(1, 25 * MIB)
    verify(begin(*([quarter] * 4)), [1] * 4)
    assert upload(quarter, quarter, quarter, quarter + b" ").status_code == 400
    checkpoint("100 MiB accepted, extra byte rejected")
    assert upload(*([small] * 21)).status_code == 400
    verify(begin(*([small] * 20)), [1] * 20)
    checkpoint("20 files accepted, 21 rejected")
    # Disconnect during page processing, reconnect to the same job.
    url = begin(large)
    with client.stream("GET", url) as stream:
        stream.raise_for_status()
        assert next(stream.iter_lines()).startswith("data: ")
    assert (
        client.get(url + "/status").raise_for_status().json()["id"]
        == url.split("/")[-1]
    )
    verify(url, [300])
    checkpoint("progress stream resumed")
    # Occupy both worker slots, then cancel a queued job and both active jobs.
    active = [begin(large) for _ in range(2)]
    queued = begin(small)
    time.sleep(0.35)
    jobs = client.get("history").raise_for_status().json()
    assert len(jobs) == 3 and all(not j["done"] for j in jobs)
    assert jobs[0]["items"][0]["status"] == "等待中"
    cleanup(queued)
    for url in active:
        cleanup(url)
    verify(begin(small), [1])
    checkpoint("cancel active and queued, retry")
    repeated = sample(12)
    for i in range(1, cycles + 1):
        verify(begin(repeated), [12])
        if i % 10 == 0 or i == cycles:
            checkpoint(f"cycle {i}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "executable", type=Path, help="Path to a packaged DocuMind server or desktop.py"
    )
    parser.add_argument("--cycles", type=int, default=30)
    args = parser.parse_args()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix="documind-stability-") as tmp:
        env = dict(os.environ, DOCUMIND_PORT=str(port), TMPDIR=tmp, TEMP=tmp, TMP=tmp)
        exe = args.executable.resolve(strict=True)
        command = [sys.executable, exe] if exe.name == "desktop.py" else [exe]
        server = subprocess.Popen([*command, "--test"], env=env)
        try:
            with httpx.Client(
                base_url=f"http://127.0.0.1:{port}/api/",
                trust_env=False,
                timeout=400,
                headers={"X-DocuMind": "1"},
            ) as c:
                for _ in range(120):
                    if server.poll() is not None:
                        raise RuntimeError("Startup failed")
                    try:
                        if c.get("health").is_success:
                            break
                    except httpx.ConnectError:
                        pass
                    time.sleep(0.5)
                else:
                    raise TimeoutError("Startup timed out")
                exercise(c, server.pid, args.cycles)
        finally:
            server.terminate()
            server.wait(timeout=20)


if __name__ == "__main__":
    main()
