#!/bin/zsh
set -eu
cd "$(dirname "$0")"
# Keep the source workspace separate from the packaged app on 8765.
export DOCUMIND_PORT=8766
url="http://127.0.0.1:$DOCUMIND_PORT"
export DOCUMIND_BUILD=$(shasum -a 256 server.py desktop.py inspection.py checkpoints.py recoveries.py office_tables.py scan_tables.py scan_arrows.py scan_charts.py chart_review.py ocr_geometry.py spacing_review.py region_review.py update_check.py vault.py pdf_layout.py pdf_shadows.py review.tsx regionReview.tsx proofread.tsx proofIndex.tsx proofIndex.css preview.tsx visual.tsx noteExport.tsx UpdateCheck.tsx wordFile.ts editor.css page_range.ts quick.tsx drafts.tsx versions.tsx pictures.tsx portable.ts noteArchive.ts bundlePicker.tsx regionZoom.css backup.ts folder.ts clipboard.ts i18n.ts markdown_output.py convert.py fidelity.py provider.py requirements.txt vision.m main.tsx style.css languages.json index.html package*.json vite.config.ts public/* | shasum -a 256 | cut -d' ' -f1)
health() { curl --noproxy '*' -fsS --max-time 2 "$url/api/health" 2>/dev/null; }
ready() { health | grep -Fq "$DOCUMIND_BUILD"; }
for candidate in 8766 8767 8768; do
  export DOCUMIND_PORT=$candidate
  url="http://127.0.0.1:$candidate"
  if ready; then
    open "$url/${DOCUMIND_START_PATH:-}"
    exit 0
  fi
  if ! health >/dev/null; then break; fi
done
if health >/dev/null; then
  echo "请先下载旧版本的任务结果，再退出旧服务。"
  exit 1
fi
if [[ ! -x .venv/bin/python ]]; then
  python3.12 -m venv .venv
fi
if [[ -f .venv/.documind-ready && requirements.txt -nt .venv/.documind-ready ]] || ! .venv/bin/python -c 'import fastapi,uvicorn,python_multipart,pymupdf,markitdown,openpyxl,httpx,PIL,defusedxml,langdetect,numpy,rapidocr_onnxruntime' 2>/dev/null; then
  .venv/bin/python -m pip install -r requirements.txt
  touch .venv/.documind-ready

fi
[[ -f .venv/.documind-ready ]] || touch .venv/.documind-ready
if [[ ! -x vision || vision.m -nt vision ]]; then
  clang -fobjc-arc vision.m -framework Foundation -framework Vision -o vision
fi
if [[ ! -x node_modules/.bin/vite || ! -d node_modules/fflate ]]; then
  npm ci
fi
for input in main.tsx review.tsx regionReview.tsx proofread.tsx proofIndex.tsx proofIndex.css preview.tsx visual.tsx noteExport.tsx UpdateCheck.tsx wordFile.ts editor.css page_range.ts quick.tsx drafts.tsx versions.tsx pictures.tsx portable.ts noteArchive.ts bundlePicker.tsx regionZoom.css backup.ts folder.ts clipboard.ts i18n.ts style.css languages.json index.html package*.json vite.config.ts public/*; do
  if [[ ! -f dist/index.html || "$input" -nt dist/index.html ]]; then
    npm run build
    break
  fi
done
echo "DocuMind 源码版 $url 启动后请保留此窗口。按 Control+C 退出并清理临时任务。已选择跨重启恢复的未完成 PDF 会保留。"
( for i in {1..60}; do if ready; then open "$url/${DOCUMIND_START_PATH:-}"; break; fi; sleep .5; done ) &
exec ./run.sh
