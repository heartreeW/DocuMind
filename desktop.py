import sys

if __name__ == "__main__":
    if sys.argv[1:2] == ["inspection.py"]:
        import json
        from pathlib import Path

        from inspection import inspect_file

        Path(sys.argv[3]).write_text(json.dumps(inspect_file(Path(sys.argv[2]))))
    elif sys.argv[1:2] == ["convert.py"]:
        import json
        from pathlib import Path

        from convert import convert

        convert(Path(sys.argv[2]), Path(sys.argv[3]), json.load(sys.stdin))
    else:
        import uvicorn

        from server import PORT, app

        if sys.platform == "win32" and "--test" not in sys.argv:
            import threading
            import time
            import webbrowser

            import httpx

            def launch():
                for _ in range(80):
                    try:
                        if httpx.get(
                            f"http://127.0.0.1:{PORT}/api/health",
                            trust_env=False,
                            timeout=1,
                        ).json()["online"]:
                            webbrowser.open(f"http://127.0.0.1:{PORT}/")
                            return
                    except (httpx.HTTPError, ValueError, KeyError, TypeError, OSError):
                        time.sleep(0.25)

            print("DocuMind - keep this window open. Press Ctrl+C to quit.")
            threading.Thread(target=launch, daemon=True).start()
        uvicorn.run(
            app,
            host="127.0.0.1",
            port=PORT,
            access_log=False,
            loop="asyncio",
            http="h11",
            ws="none",
        )
