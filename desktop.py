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

        uvicorn.run(
            app,
            host="127.0.0.1",
            port=8765,
            access_log=False,
            loop="asyncio",
            http="h11",
            ws="none",
        )
