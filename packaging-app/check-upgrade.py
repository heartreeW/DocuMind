"""Check an upgrade with real application servers and isolated Chrome profiles."""

import argparse
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx


def run_phase(exe, port, folder, phase):
    origin = f"http://127.0.0.1:{port}/"
    server = subprocess.Popen(
        [exe, "--test"], env=dict(os.environ, DOCUMIND_PORT=str(port))
    )
    try:
        with httpx.Client(trust_env=False, timeout=3) as client:
            for _ in range(120):
                if server.poll() is not None:
                    raise RuntimeError("The packaged server exited during startup")
                try:
                    if (
                        client.get(origin + "api/health")
                        .raise_for_status()
                        .json()["online"]
                    ):
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(0.5)
            else:
                raise RuntimeError("Server did not start")
        subprocess.run(
            ["node", Path(__file__).with_name("upgrade.cjs"), phase, folder, origin],
            check=True,
            timeout=180,
        )
        if phase == "restore":
            subprocess.run(
                ["node", Path(__file__).with_name("first-run.cjs"), origin],
                check=True,
                timeout=180,
            )
            for smoke in (
                "smoke-proofread.cjs",
                "smoke-reconnect.cjs",
                "smoke-draft-save.cjs",
            ):
                subprocess.run(
                    ["node", Path(__file__).resolve().parents[1] / smoke],
                    env=dict(os.environ, DOCUMIND_PORT=str(port)),
                    check=True,
                    timeout=180,
                )
    finally:
        server.terminate()
        server.wait(timeout=20)


def install(setup, folder):
    # An Inno installation also writes per-user registration and shortcuts.
    # Only use disposable Windows CI runners for the installation steps.
    if sys.platform != "win32":
        return setup
    if os.environ.get("DOCUMIND_RUNNER") != "github-hosted":
        raise RuntimeError("Use a disposable GitHub-hosted Windows runner")
    dest = folder / "Installed"
    subprocess.run(
        [setup, "/VERYSILENT", "/NORESTART", f"/DIR={dest}"], check=True, timeout=180
    )
    return dest / "DocuMind.exe"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old", type=Path)
    parser.add_argument("new", type=Path)
    parser.add_argument("--stability", action="store_true")
    args = parser.parse_args()
    old, new = args.old.resolve(strict=True), args.new.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="documind-upgrade-") as tmp:
        folder = Path(tmp)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        run_phase(install(old, folder), port, folder, "seed")
        installed = install(new, folder)
        if sys.platform == "win32":
            # Inno's setup stub can be 32-bit. Verify the installed app itself.
            with installed.open("rb") as binary:
                binary.seek(0x3C)
                binary.seek(int.from_bytes(binary.read(4), "little"))
                if binary.read(6) != b"PE\0\0\x64\x86":
                    raise RuntimeError("Expected an x64 DocuMind executable")
            print("Verified installed DocuMind.exe x64", flush=True)
        for step in ("upgrade", "restart", "restore"):
            run_phase(installed, port, folder, step)
        if args.stability:
            command = [
                sys.executable,
                Path(__file__).with_name("check-stability.py"),
                installed,
                "--cycles",
                "100",
                "--mixed-batches",
                "5",
            ]
            if sys.platform == "win32":
                command.append("--windows-startup")
            subprocess.run(command, check=True)
