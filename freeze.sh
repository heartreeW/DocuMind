#!/bin/zsh
set -eu
.venv/bin/pyinstaller -y --name DocuMindServer --distpath build/runtime --collect-all magika --collect-all markitdown --collect-all onnxruntime --collect-all pymupdf --collect-data certifi --hidden-import mammoth --hidden-import pptx --add-data 'languages.json:.' --add-data 'dist:dist' --add-binary 'vision:.' desktop.py
