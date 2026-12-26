<p align="center"><img src="public/logo.svg" width="80" alt="DocuMind"></p>
<h1 align="center">DocuMind</h1>
<p align="center"><strong>Any Document. Any Model. Structured Knowledge.</strong></p>
<p align="center">v0.3.0 Beta 1 · Windows x64 / macOS arm64 · 7 interface languages</p>

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**Convert documents and images to Markdown locally.** Apple Vision on macOS and RapidOCR on Windows work without an API key.

## Try v0.3.0 Beta 1 from source

The [published installers](https://github.com/heartreeW/DocuMind/releases) and screenshots below are for v0.2.0 Beta 2. On Mac, open `启动 DocuMind.command` in the [source checkout](CONTRIBUTING.md) and use the tab it opens.

1. Drop in files. **Automatic** checks the contents locally and runs OCR as needed. **Source fidelity** keeps embedded images and transcribes only scans and standalone images. **Local only** runs OCR on all extracted images.
2. To use a model, configure it under **Models** and select **AI enhanced**. A star marks the preferred profile. The browser saves profiles without keys.
3. Open **Quality report** and click a formula cell or flagged reading to compare it with the source. Check names, units and values. The checks can miss errors or flag valid text.
4. Edit the Markdown and press Ctrl+S or ⌘S in the editor. Download the updated ZIP before quitting. Reports retain the initial readings even after edits.

![DocuMind workspace](assets/screenshots/workspace-en.png)

[Engine settings](assets/screenshots/engines.png) · [Markdown preview](assets/screenshots/preview.png) · [Quality report](assets/screenshots/report.png)

## Your first conversion · v0.2.0 Beta 2

1. [Download an installer](https://github.com/heartreeW/DocuMind/releases). Run Setup on Windows or drag DocuMind to Applications from the Mac disk image.
2. Open the [workspace](http://127.0.0.1:8765/), drop in a file and select **Convert files**. Leave Apple Vision / RapidOCR selected to process it locally.
3. Open **Compare original** to view the source and Markdown side by side. Check **Quality report** for warnings and formulas that need review.
4. Select **Download ZIP** to keep images and reports. A standalone MD download contains only the text and relative links.

The interface starts in English. The top-right menu also offers Simplified Chinese, Traditional Chinese, Japanese, French, Italian and German. The browser remembers your choice. Generated headings follow the selected language. Your source text is not translated.

## What to check

| Input | Output and limits |
| --- | --- |
| PDF | Text by page. Pages without a text layer are rendered for OCR. Check reading order and complex tables. |
| DOCX, PPTX | Inline images follow parser order. Floating objects may move. |
| XLSX | Worksheet tables with formula and cache records. Only direct division between two numeric cells in the same sheet is independently checked. |
| PNG, JPG, JPEG, WEBP | Original image and optional OCR. Check names, digits and handwriting against the image. |

In the [sample workbook preview](assets/screenshots/preview.png), 185 of 215 seedlings survived. With no cached value for `=E2/D2`, DocuMind calculated 86.0% at the sheet’s display precision. The [report](assets/screenshots/report.png) keeps the formula, inputs and result. The source stays unchanged.

**Limits** · 20 files per batch, 30 MB each, 100 MB total, 300 pages per PDF and 100 images per document. Remove encryption first. Each file has a six-minute timeout.

## Choose an engine

- **Windows x64** · RapidOCR   /   **macOS arm64** · Apple Vision
- **Local model** connects to a running compatible service such as Ollama or LM Studio. The interface was tested with a mock server.
- **Cloud and custom** options include OpenAI, Cloudflare, Claude, Gemini, DeepSeek, Grok and compatible APIs. Request formats were tested with mocks. Live credentials have not been verified. Use **Test image recognition** with a vision model. Text-only models cannot perform OCR.

See [provider setup](docs/providers.md) before sending images to another service. External OCR sends images or rendered pages to the chosen endpoint and may incur charges. API keys are temporary. Only process trusted files.

## Keep your results

The ZIP maps files through `manifest.json`. Each successful numbered folder contains `document.md`, `report.json` and any images in `assets/`. Keep these paths together. Download before stopping the service. Delete individual jobs in **History**. A normal shutdown with Control+C clears the session. A crash may leave temporary files.

## Desktop beta

Windows users should keep the console open and quit with Ctrl+C. On Mac use the menu bar. The Windows installer is unsigned and the Mac app is ad hoc signed without notarization.

[Installation](docs/installation.md) · [Providers](docs/providers.md) · [FAQ](docs/faq.md) · [Architecture](docs/architecture.md) · [Security](SECURITY.md) · [Development](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)
