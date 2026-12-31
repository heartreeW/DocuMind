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

        class DesktopServer(uvicorn.Server):
            async def startup(self, sockets=None):
                await super().startup(sockets=sockets)
                if not self.started:
                    return
                if "--launcher-pipe" in sys.argv:
                    print("DOCUMIND_READY", flush=True)
                elif sys.platform == "win32" and "--test" not in sys.argv:
                    import threading
                    import webbrowser

                    print("DocuMind - keep this window open. Press Ctrl+C to quit.")
                    threading.Thread(
                        target=webbrowser.open,
                        args=(f"http://127.0.0.1:{PORT}/",),
                        daemon=True,
                    ).start()

        config = uvicorn.Config(
            app,
            host="127.0.0.1",
            port=PORT,
            access_log=False,
            loop="asyncio",
            http="h11",
            ws="none",
        )
        DesktopServer(config).run()
