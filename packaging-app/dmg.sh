#!/bin/zsh
set -eu
mkdir -p build/disk
ditto release/DocuMind.app build/disk/DocuMind.app
ln -sfn /Applications build/disk/Applications
hdiutil create -ov -format UDZO -volname DocuMind -srcfolder build/disk release/DocuMind-macOS-arm64.dmg
"${DOCUMIND_PYTHON:-python3}" packaging-app/signing.py mac-dmg
hdiutil verify release/DocuMind-macOS-arm64.dmg
