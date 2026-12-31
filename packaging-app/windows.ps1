$ErrorActionPreference="Stop"
python -m PyInstaller -y --python-option "X utf8" --name DocuMind --icon assets/DocuMind.ico --distpath build/runtime --collect-all magika --collect-all markitdown --collect-all onnxruntime --collect-all rapidocr_onnxruntime --collect-all pymupdf --collect-data langdetect --collect-data certifi --hidden-import mammoth --hidden-import pptx --add-data "languages.json:." --add-data "dist:dist" desktop.py
if ($LASTEXITCODE) {exit $LASTEXITCODE}
python packaging-app/signing.py win-app
if ($LASTEXITCODE) {exit $LASTEXITCODE}
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" packaging-app/windows.iss
if ($LASTEXITCODE) {exit $LASTEXITCODE}
python packaging-app/signing.py win-setup
if ($LASTEXITCODE) {exit $LASTEXITCODE}
$setup=Start-Process release/DocuMind-Windows-x64-Setup.exe -ArgumentList "/VERYSILENT","/NORESTART","/DIR=$env:RUNNER_TEMP\Installed" -Wait -PassThru
if ($setup.ExitCode) {exit $setup.ExitCode}
python packaging-app/check-startup.py "$env:RUNNER_TEMP\Installed\DocuMind.exe"
if ($LASTEXITCODE) {exit $LASTEXITCODE}
python packaging-app/check.py "$env:RUNNER_TEMP\Installed\DocuMind.exe"
exit $LASTEXITCODE
