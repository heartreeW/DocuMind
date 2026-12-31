#!/bin/zsh
set -eu
app=release/DocuMind.app
base=$app/Contents
mkdir -p "$base/MacOS" "$base/Resources"
ditto build/runtime/DocuMindServer "$base/Resources/DocuMindServer"
ditto dist "$base/Resources/DocuMindServer/_internal/dist"
cp languages.json "$base/Resources/DocuMindServer/_internal/"
cp assets/DocuMind.icns "$base/Resources/"
clang -fobjc-arc launcher.m -framework Cocoa -o "$base/MacOS/DocuMind"
cat > "$base/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>DocuMind</string>
<key>CFBundleExecutable</key><string>DocuMind</string>
<key>CFBundleIdentifier</key><string>local.documind.desktop</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.6.0</string>
<key>CFBundleVersion</key><string>22</string>
<key>CFBundleIconFile</key><string>DocuMind</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
"${DOCUMIND_PYTHON:-python3}" packaging-app/signing.py mac-app
