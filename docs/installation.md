# Install DocuMind v0.6.0

[English](../README.md) · [简体中文](../README.zh-CN.md) · [繁體中文](../README.zh-TW.md)

## Desktop and offline downloads

Choose one file from [v0.6.0 · build 33](https://github.com/heartreeW/DocuMind/releases/tag/v0.6.0). The desktop editions include the local conversion service. They do not require a separate Python or Node.js installation.

| Device or task | File | First step |
|---|---|---|
| Windows x64 | [Setup EXE](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-Windows-x64-Setup.exe) | Run the [unsigned installer](#windows-x64). |
| Mac with Apple silicon | [DMG](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-macOS-arm64.dmg) | Drag DocuMind into Applications. The [app](#apple-silicon-desktop) is ad hoc signed and has no Apple notarization. |
| Writing and editing only | [Offline HTML](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-Notes.html) | Save the file and open it in your browser. Use the desktop app for OCR and conversion. |

Compare the downloaded file’s SHA-256 digest with [SHA256SUMS.txt](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/SHA256SUMS.txt). In the download directory, use `shasum -a 256 DocuMind-macOS-arm64.dmg` on macOS or `Get-FileHash .\DocuMind-Windows-x64-Setup.exe` in PowerShell. Substitute the HTML filename for the offline editor.

**Before upgrading**, download your results and [back up drafts](faq.md#how-do-i-move-my-drafts-and-saved-versions-to-another-browser). If the older version only backs up current drafts, download saved versions separately. Quit the old desktop app before launching the new one. Keep the same browser profile. For the offline editor, keep the same file path when possible. See the [first conversion walkthrough](guide.md).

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

The launcher creates a missing virtual environment, installs Python dependencies when imports fail, compiles the Vision helper and builds the web bundle as needed. It tries ports 8766 through 8768 and reuses a matching source build. Use the browser tab that the launcher opens. The desktop app remains on port 8765. Keep the original Terminal window open.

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

**安装包用户**可在[发布页](https://github.com/heartreeW/DocuMind/releases/tag/v0.6.0)下载 Windows x64 的 EXE、Apple 芯片 Mac 的 DMG 或离线笔记 HTML。Windows 安装包未签名，Mac 应用仅有本地签名，未经公证。升级前请下载转换结果、备份草稿并退出旧版。旧版若不支持备份历史版本，请单独下载需要的版本。详见[中文教程](guide.zh-CN.md)。

**Mac 源码用户**请在项目目录运行上面的环境检查命令。首次安装需要联网下载依赖。双击启动脚本后保留终端窗口。更新源码后若仍显示旧版，请执行手动构建步骤。重启前先下载结果，正常退出会清理本次任务。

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

Run `DocuMind-Windows-x64-Setup.exe` after checking the download. The installer is unsigned. It installs for your user and adds a Start menu shortcut. Keep the console open during use and press Ctrl+C to stop after downloading results. The local engine is RapidOCR. No separate Python or OCR installation is needed for the packaged build.

## Release automation

Run Desktop installers manually for test artifacts. A pushed version tag matching v* runs both builds and publishes after both tests pass. Tags with a hyphen produce prereleases. Check the package and installer versions before tagging.
