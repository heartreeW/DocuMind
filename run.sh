#!/bin/zsh
cd "$(dirname "$0")"
exec .venv/bin/python -m uvicorn server:app --host 127.0.0.1 --port "${DOCUMIND_PORT:-8765}" --no-access-log
