# Install on macOS

[English](../README.md) · [简体中文](../README.zh-CN.md) · [繁體中文](../README.zh-TW.md)

## From a source checkout

Use macOS with Apple Vision, Apple Command Line Tools, Python 3.12, Node.js 22 and npm. Check that these commands work in Terminal. The first build needs network access to package registries.

```sh
xcode-select -p
python3.12 --version
node --version
npm --version
```

If developer tools are missing, run `xcode-select --install`. Install missing runtimes from [Python](https://www.python.org/downloads/macos/) and [Node.js](https://nodejs.org/). Open Terminal in the project folder and run the launcher, or double-click it in Finder.

```sh
./启动\ DocuMind.command
```

The launcher creates a missing virtual environment, installs Python dependencies when imports fail, compiles the Vision helper and builds a missing web bundle. It opens [DocuMind](http://127.0.0.1:8766/) and reuses a matching source build. The desktop app remains on port 8765. Keep the original Terminal window open.

## Manual build or refresh

Run these commands from the project directory. Skip the first command if the environment already exists. Before restarting an existing server, download everything you want to keep.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
clang -fobjc-arc vision.m -framework Foundation -framework Vision -o vision
npm ci
npm run check
npm run build
DOCUMIND_PORT=8766 ./run.sh
```

After startup, open [health](http://127.0.0.1:8766/api/health) in another tab. Check for `"online":true`. Stop the server with Control+C when finished. For the bundled app, see [Apple Silicon desktop](#apple-silicon-desktop). The repository contains the build scripts and [app icon](../assets/DocuMind.icns). The compiled app is excluded from Git.

## 中文快速指南

请在项目目录运行上面的环境检查命令。首次安装需要联网下载依赖。双击启动脚本后保留终端窗口。更新源码后若仍显示旧版，请执行手动构建步骤。重启前先下载结果，正常退出会清理本次任务。

## Apple Silicon desktop

For a prepared build, open DocuMind.app. Use the DocuMind menu bar item to reopen the browser or quit. Save results before quitting. This local build uses an ad hoc signature and has no Apple notarization. Only one server should use port 8765 at a time.

To build on the development Mac, complete the manual build above without starting the server. Use a clean output directory for each build.

```sh
.venv/bin/python -m pip install pyinstaller==6.22.3
zsh freeze.sh
zsh bundle.sh
open release/DocuMind.app
```

## Windows x64

Download `DocuMind-Windows-x64-Setup.exe` from the desired version on [GitHub Releases](https://github.com/heartreeW/DocuMind/releases). Compare its SHA-256 hash with SHA256SUMS.txt using PowerShell `Get-FileHash .\DocuMind-Windows-x64-Setup.exe`. The installer is unsigned. It installs for your user and adds a Start menu shortcut. Keep the console open during use and press Ctrl+C to stop after downloading results. The local engine is RapidOCR. No separate Python or OCR installation is needed for the packaged build.

## Release automation

Run Desktop installers manually for test artifacts. A pushed version tag matching v* runs both builds and publishes after both tests pass. Tags with a hyphen produce prereleases. Check the package and installer versions before tagging.
