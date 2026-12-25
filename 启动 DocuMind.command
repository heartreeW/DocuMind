#!/bin/zsh
set -e
cd "$(dirname "$0")"
url=http://127.0.0.1:8765
ready() { curl -fsS --max-time 2 "$url/api/health" 2>/dev/null | grep -q '"online":true'; }
if ready; then
  open "$url/"
  exit
fi
if [[ ! -x .venv/bin/python ]]; then
  python3.12 -m venv .venv
fi
if ! .venv/bin/python -c 'import fastapi,uvicorn,python_multipart,pymupdf,markitdown,openpyxl,httpx,PIL' 2>/dev/null; then
  .venv/bin/python -m pip install -r requirements.txt
fi
if [[ ! -x vision || vision.m -nt vision ]]; then
  clang -fobjc-arc vision.m -framework Foundation -framework Vision -o vision
fi
if [[ ! -f dist/index.html ]]; then
  npm ci
  npm run build
fi
echo "DocuMind 已启动后请保留此窗口。按 Control+C 退出并清除本次任务。"
( for i in {1..60}; do if ready; then open "$url/"; break; fi; sleep .5; done ) &
exec ./run.sh
