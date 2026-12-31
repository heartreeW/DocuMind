"""Browser + process integration test for temporary and restartable local PDFs."""

import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx


def run(phase, store, cmd):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory() as scratch:
        env = dict(
            os.environ,
            DOCUMIND_PORT=str(port),
            DOCUMIND_RECOVERY_HOME=str(store),
            DOCUMIND_PYTHON=sys.executable,
            TMPDIR=scratch,
            TEMP=scratch,
            TMP=scratch,
        )
        child = subprocess.Popen([*cmd, "--test"], env=env)
        try:
            for _ in range(120):
                try:
                    if httpx.get(
                        f"http://127.0.0.1:{port}/api/health", trust_env=False
                    ).is_success:
                        break
                except httpx.ConnectError:
                    time.sleep(0.15)
                assert child.poll() is None
            else:
                raise TimeoutError()
            subprocess.run(
                ["node", "smoke-restart.cjs", phase], env=env, check=True, timeout=165
            )
        finally:
            child.terminate()
            child.wait(timeout=30)
        if phase in ("recover", "empty"):
            assert not list(store.glob("*/source.pdf"))
        else:
            assert len(list(store.glob("*/source.pdf"))) == 1


if __name__ == "__main__":
    command = [sys.argv[1]] if len(sys.argv) > 1 else [sys.executable, "desktop.py"]
    with tempfile.TemporaryDirectory() as d:
        for phase in ("pause", "recover", "interrupt", "recover", "empty"):
            run(phase, Path(d), command)
