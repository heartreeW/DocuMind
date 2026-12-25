import sys

if __name__ == "__main__":
    if sys.argv[1:2] == ["convert.py"]:
        from convert import convert
        import json
        from pathlib import Path

        convert(Path(sys.argv[2]), Path(sys.argv[3]), json.load(sys.stdin))
    else:
        import uvicorn
        from server import app

        if sys.platform == "win32" and "--test" not in sys.argv:
            import threading, webbrowser, time, httpx

            def launch():
                for _ in range(80):
                    try:
                        if httpx.get(
                            "http://127.0.0.1:8765/api/health",
                            trust_env=False,
                            timeout=1,
                        ).json()["online"]:
                            webbrowser.open("http://127.0.0.1:8765/")
                            return
                    except Exception:
                        time.sleep(0.25)

            print("DocuMind - keep this window open. Press Ctrl+C to quit.")
            threading.Thread(target=launch, daemon=True).start()
        uvicorn.run(
            app,
            host="127.0.0.1",
            port=8765,
            access_log=False,
            loop="asyncio",
            http="h11",
            ws="none",
        )
