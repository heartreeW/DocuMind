#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export DOCUMIND_START_PATH='?quick=1'
exec "./启动 DocuMind.command"
