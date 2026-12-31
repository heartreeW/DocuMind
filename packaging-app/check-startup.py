"""Exercise the launcher handshake on a temporary loopback port, with no GUI."""

import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import httpx

command = [sys.executable, "desktop.py"] if len(sys.argv) == 1 else [sys.argv[1]]
command.append("--launcher-pipe")
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    port = listener.getsockname()[1]
    env = dict(os.environ, DOCUMIND_PORT=str(port))
    conflict = subprocess.run(
        command, check=False, env=env, capture_output=True, timeout=45
    )
    assert conflict.returncode and b"DOCUMIND_READY" not in conflict.stdout

start = time.monotonic()
proc = subprocess.Popen(command, env=env, stdout=subprocess.PIPE)
try:
    ready = threading.Event()

    def read_pipe():
        for line in proc.stdout:
            if line.strip() == b"DOCUMIND_READY":
                ready.set()
                return

    threading.Thread(target=read_pipe, daemon=True).start()
    assert ready.wait(30), "Missing startup signal"
    elapsed = time.monotonic() - start
    result = httpx.get(f"http://127.0.0.1:{port}/api/health", trust_env=False)
    assert result.raise_for_status().json()["online"] and proc.poll() is None
    print(f"{Path(command[0]).name} reported ready after {elapsed:.3f}s")
finally:
    if proc.poll() is None:
        proc.terminate()
        proc.wait(timeout=15)
