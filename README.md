<p align="center"><img src="public/logo.svg" width="80" alt="DocuMind"></p>
<h1 align="center">DocuMind</h1>
<p align="center"><strong>Any Document. Any Model. Structured Knowledge.</strong></p>
<p align="center">v0.4.0-beta.1 · Windows x64 / macOS arm64 · 7 interface languages</p>

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**Convert documents and images to Markdown locally.** Apple Vision on macOS and RapidOCR on Windows work without an API key.

**Testing 0.4.0-rc.2 (build 16).** The public download is still Beta 1. For results with images, choose **MD + images** and reopen the ZIP from the home page. On Windows, overlapping English words on a single line get two extra OCR checks. Please verify ambiguous letters and digits against the image.

## Install v0.4.0-beta.1

[Download the prerelease](https://github.com/heartreeW/DocuMind/releases/tag/v0.4.0-beta.1). Run Setup on Windows x64 or drag DocuMind into Applications on Apple Silicon. Screenshots below show Beta 2 of v0.2.0.

Switch to **Full workspace** to customize conversion settings.

1. Drop in files. **Automatic** checks the contents locally and runs OCR as needed. **Source fidelity** keeps embedded images and transcribes only scans and standalone images. **Local only** runs OCR on all extracted images.
2. To use a model, configure it under **Models** and select **AI enhanced**. A star marks the preferred profile. The browser saves profiles without keys.
3. Open **Quality report** and click a formula cell or flagged reading to compare it with the source. Check names, units and values. The checks can miss errors or flag valid text.
4. Edit the Markdown and press Ctrl+S or ⌘S in the editor. Download the updated ZIP before quitting. Reports retain the initial readings even after edits.

![DocuMind workspace](assets/screenshots/workspace-en.png)

[Engine settings](assets/screenshots/engines.png) · [Markdown preview](assets/screenshots/preview.png) · [Quality report](assets/screenshots/report.png)

## Quick mode

**Source preview** · Open **Restore draft** to search titles and body text or star a draft. In a note, choose **Visual editor** to edit headings, text, tasks and individual cells. Use the controls below a regular pipe-delimited table to add rows or columns. Esc cancels the current field edit. Undo and redo apply to this editing session. Use **Split view** for code and complex Markdown. Pasted screenshots go at the end in visual mode. These features require the current source build or its generated offline HTML.

**Categories and versions in the source preview** · Under **Restore draft**, use the folder menu beside a note to assign a category. You can search by category and sort by title or last edit. Before a major edit, wait for autosave and select **Version history → Save version**. Each draft can hold up to 10 manual versions with linked images. Preview, download or restore any version as a separate draft. Deleting a draft also deletes its versions. ZIP backups preserve categories and current content only. Download older versions separately.

**Local copies in the source preview** · Under **Restore draft**, filter the list if needed and choose **Back up listed drafts**. The unencrypted ZIP contains a folder per note with `note.md` and any linked images. Use **Import backup** to add copies without replacing existing drafts. In supported browsers, **Save to folder** creates and verifies a new subfolder each time. Use **Open note folder** to select that subfolder. Other browsers can use MD or ZIP downloads. The preview accepts up to 10 MiB of UTF-8 text and 1,000 pictures per note, with a combined 110 MiB limit. Browser draft storage may be smaller.

After conversion, choose **Open as note** to keep editing a separate copy. Edits leave the conversion intact. If an image is missing, **Relink images** lets you select matching files from the original assets folder.

For a quick start, use **Quick mode** or run `简易转换.command` from the source folder on Mac. Drop an office document, PDF or picture to start local conversion. Paste a screenshot directly on the start page. The full workspace still offers engine settings and manual control.

New visitors start in Quick mode. A browser with earlier DocuMind settings starts in the full workspace. Switching views remembers your choice. New and edited notes are saved as local drafts by default. Use **Restore draft** to resume or delete one, or clear the list. Turning autosave off keeps existing drafts. Drafts belong to this browser and address, and can be lost when browser data is cleared. Download important notes.

- **New note** opens a Markdown editor with a live preview. Open one UTF-8 MD or TXT file up to 1 MB (v0.4.0-beta.1), or paste text into an empty note. For supported web selections, choose **Keep pasted formatting** to retain headings, lists and links. External images are never fetched.
- In the Markdown pane, paste a screenshot at the cursor to keep the original image. In the local app, click **Read text**, check the transcription and insert it under the image if needed. The offline HTML editor keeps pictures and exports ZIP files without running OCR.
- Paste a rectangular range from a spreadsheet, select its rows and click **Make table**. The first row becomes the header. Click a checkbox in the preview to update the task in Markdown.
- **Download MD** saves the text. **MD + images** downloads the current document and its linked local pictures. Open this ZIP directly to keep editing in DocuMind. For other editors, unzip the file and keep the `assets` folder next to the Markdown. Use the full ZIP for reports and other files in the batch.
- [Download the offline editor](https://github.com/heartreeW/DocuMind/releases/download/v0.4.0-beta.1/DocuMind-Notes.html) and open the HTML file in your browser. No installation is required. Download a copy of your note before clearing browser data. To build from source, run `npm run notes`.

## Your first conversion · v0.2.0 Beta 2

1. [Download an installer](https://github.com/heartreeW/DocuMind/releases). Run Setup on Windows or drag DocuMind to Applications from the Mac disk image.
2. Open the [workspace](http://127.0.0.1:8765/), drop in a file and select **Convert files**. Leave Apple Vision / RapidOCR selected to process it locally.
3. Open **Compare original** to view the source and Markdown side by side. Check **Quality report** for warnings and formulas that need review.
4. Select **Download ZIP** to keep images and reports. A standalone MD download contains only the text and relative links.

The interface starts in English. The top-right menu also offers Simplified Chinese, Traditional Chinese, Japanese, French, Italian and German. The browser remembers your choice. The v0.3 installers use the interface language for generated labels. Source text stays in its original language.

### PDF review

With structure enabled, DocuMind can join ruled tables that meet at a page boundary with aligned columns and a repeated header or consistent numeric fields. This includes a header alone at the bottom of a page. Select a table in **Quality report** to compare that page’s region with its Markdown. Turn off **Join matching PDF tables across pages** before converting to keep separate tables.

Source fidelity also checks for a large scanned body when the only native text is in the margins. Simple two-column prose can be reordered. Review mixed layouts, merged cells and numbers that resemble letters against the original. Scanned tables do not receive the native grid matching described above.

## Output settings

New conversions use the source language for generated labels by default. Open **Output settings** to match the interface or select a language. Short, mixed-language and unsupported inputs may need a manual choice. The fallback is English. Changing the interface leaves saved Markdown intact.

Images and structure are included by default. Simple horizontal flows with visible arrows can be reconstructed. Check the original for complex diagrams. Turning off images removes image links and files from the export. The app retains the images for review until job cleanup. OCR headings, AI analysis and review reminders are optional. The JSON report can still contain OCR text and model output.

## What to check

| Input | Output and limits |
| --- | --- |
| PDF | Text by page. Pages without a text layer are rendered for OCR. Check reading order and complex tables. |
| DOCX, PPTX | Inline images follow parser order. Floating objects may move. |
| XLSX | Worksheet tables with formula and cache records. Only direct division between two numeric cells in the same sheet is independently checked. |
| PNG, JPG, JPEG, WEBP | Original image and optional OCR. Check names, digits and handwriting against the image. |

**OCR review in the source preview** · If the result flags similar letters or digits, select **Review OCR text** before editing the Markdown. Compare each highlighted occurrence with the original. Keep it, enter your own reading or accept the proposed correction. Select **Save & update ZIP** to include your changes. The original image stays intact. Excel conversions also preserve common zero-padded identifiers, decimal places, percentages and numeric date formats.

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
