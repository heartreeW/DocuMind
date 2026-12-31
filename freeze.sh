#!/bin/zsh
set -eu
"${DOCUMIND_PYTHON:-.venv/bin/python}" -m PyInstaller -y --name DocuMindServer --distpath build/runtime --collect-all magika --collect-all markitdown --collect-all onnxruntime --collect-all rapidocr_onnxruntime --collect-all pymupdf --collect-data langdetect --collect-data certifi --hidden-import mammoth --hidden-import pptx --add-data 'languages.json:.' --add-data 'dist:dist' --add-binary 'vision:.' desktop.py
