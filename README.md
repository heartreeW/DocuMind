<p align="center"><img src="public/logo.svg" width="80" alt="DocuMind"></p>
<h1 align="center">DocuMind</h1>
<p align="center"><strong>Any Document. Any Model. Structured Knowledge.</strong></p>
<p align="center">v0.6.0 · build 33 · Windows x64 / macOS arm64 · 7 interface languages</p>

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

[Getting started with DocuMind](docs/guide.md) · [简体中文使用教程](docs/guide.zh-CN.md)

**Convert documents and images to Markdown locally.** Apple Vision on macOS and RapidOCR on Windows work without an API key.

**Before upgrading**, download your conversion results and back up your drafts. If your current version lacks **Back up with history**, download any older versions you want to keep separately.

## Install v0.6.0

[Windows x64](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-Windows-x64-Setup.exe) · [macOS · Apple Silicon](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-macOS-arm64.dmg) · [Offline editor](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-Notes.html) · [SHA-256](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/SHA256SUMS.txt)

Run Setup on Windows or open the DMG and drag DocuMind into Applications on Mac. The Windows installer is unsigned. The Mac app has a local signature and is not notarized.

Switch to **Full workspace** to customize conversion settings.

1. Drop in files. **Automatic** checks the contents locally and runs OCR as needed. **Source fidelity** keeps embedded images and transcribes only scans and standalone images. **Local only** runs OCR on all extracted images.
2. In **Models**, choose a provider, enter your API key and click **Load models**. Select a model or enter its ID, then run **Test image recognition** before using **AI enhanced**. A star marks the preferred profile. Saved profiles exclude keys.
3. Open **Quality report** and click a formula cell or flagged reading to compare it with the source. Check names, units and values. The checks can miss errors or flag valid text.
4. Edit the Markdown and press Ctrl+S or ⌘S in the editor. Download the updated ZIP before quitting. Reports retain the initial readings even after edits.

![Quick mode](assets/screenshots/quick-en.png)

Earlier workspace screenshots · [Engine settings](assets/screenshots/engines.png) · [Markdown preview](assets/screenshots/preview.png) · [Quality report](assets/screenshots/report.png)

## Quick mode

**Visual editing** · Open **Restore draft** to search titles and body text or star a draft. In a note, choose **Visual editor** to edit headings, text, tasks and individual cells. Use the controls below a regular pipe-delimited table to add rows or columns. Esc cancels the current field edit. Undo and redo apply to this editing session. Use **Split view** for code and complex Markdown. Select a heading, paragraph, quote, list or table before pasting or inserting an image. The line shows where it will appear, after the whole block. Without a marked position, images go at the end.

**Categories and versions** · Under **Restore draft**, use the folder menu beside a note to assign a category. You can search by category and sort by title or last edit. Before a major edit, wait for autosave and select **Version history → Save version**. Each draft can hold up to 10 manual versions with linked images. Preview, download or restore any version as a separate draft. Deleting a draft also deletes its versions. The default backup includes current drafts and categories. Choose **Back up with history** to include saved versions and their pictures. The ZIP is unencrypted and older versions may contain sensitive text or images you have since deleted.

**Local copies** · Under **Restore draft**, filter the list if needed and choose **Back up listed drafts**. The unencrypted ZIP contains a folder per note with `note.md` and any linked images. Use **Import backup** to add copies without replacing existing drafts. In supported browsers, **Save to folder** creates and verifies a new subfolder each time. Use **Open note folder** to select that subfolder. Other browsers can use MD or ZIP downloads. DocuMind accepts up to 10 MiB of UTF-8 text and 1,000 pictures per note, with a combined 110 MiB limit. Browser draft storage may be smaller.

After conversion, choose **Open as note** to keep editing a separate copy. Edits leave the conversion intact. If an image is missing, **Relink images** lets you select matching files from the original assets folder.

For a quick start, use **Quick mode** or run `简易转换.command` from the source folder on Mac. Drop an office document, PDF or picture to start local conversion. Paste a screenshot directly on the start page. The full workspace still offers engine settings and manual control.

New visitors start in Quick mode. A browser with earlier DocuMind settings starts in the full workspace. Switching views remembers your choice. New and edited notes are saved as local drafts by default. Use **Restore draft** to resume or delete one, or clear the list. Turning autosave off keeps existing drafts. Drafts belong to this browser and address, and can be lost when browser data is cleared. Download important notes.

- **New note** opens a Markdown editor with a live preview. Open one UTF-8 MD or TXT file up to 10 MiB, or paste text into an empty note. For supported web selections, choose **Keep pasted formatting** to retain headings, lists and links. External images are never fetched.
- In the Markdown pane, paste a screenshot at the cursor to keep the original image. In the local app, click **Read text**, check the transcription and insert it under the image if needed. The offline HTML editor keeps pictures and exports ZIP files without running OCR.
- Paste a rectangular range from a spreadsheet, select its rows and click **Make table**. The first row becomes the header. Click a checkbox in the preview to update the task in Markdown.
- **Download MD** saves the text. **MD + images** downloads the current document and its linked local pictures. Open this ZIP directly to keep editing in DocuMind. For other editors, unzip the file and keep the `assets` folder next to the Markdown. Use the full ZIP for reports and other files in the batch.
- [Download the offline editor](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-Notes.html) and open the HTML file in your browser. No installation is required. Download a copy of your note before clearing browser data. To build from source, run `npm run notes`.

## Your first conversion

1. [Download an installer](https://github.com/heartreeW/DocuMind/releases). Run Setup on Windows or drag DocuMind to Applications from the Mac disk image.
2. Open [DocuMind](http://127.0.0.1:8765/) and choose a file. Quick mode starts local conversion automatically. In the full workspace, select **Convert files**.
3. Open **Compare original** to view the source and Markdown side by side. Check **Quality report** for warnings and formulas that need review.
4. Choose **MD + images** to keep a note with its pictures. Open that ZIP directly from the home page to edit it again. A plain MD contains only text and image links.

The interface starts in English. The top-right menu also offers Simplified Chinese, Traditional Chinese, Japanese, French, Italian and German. The browser remembers your choice. Source text stays in its original language.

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

**OCR review** · If the result flags similar letters or digits, select **Review OCR text** before editing the Markdown. Compare each highlighted occurrence with the original. Keep it, enter your own reading or accept the proposed correction. Select **Save & update ZIP** to include your changes. The original image stays intact. Excel conversions also preserve common zero-padded identifiers, decimal places, percentages and numeric date formats.

**Review a long document** · When multiple items are flagged, open **Review list** to search by text, page or image name. Choose **Pending numbers and IDs** to filter the list. In the review panel, **Numbers and IDs first** changes the order of checks. Confirm each change against the original.

In the [sample workbook preview](assets/screenshots/preview.png), 185 of 215 seedlings survived. With no cached value for `=E2/D2`, DocuMind calculated 86.0% at the sheet’s display precision. The [report](assets/screenshots/report.png) keeps the formula, inputs and result. The source stays unchanged.

**Limits** · 20 files per batch, 30 MB each, 100 MB total, 300 pages per PDF and 100 images per document. Remove encryption first. Each file has a six-minute timeout.

In the full workspace, enter a PDF range like `2-4, 8` to keep those original page numbers. For a single local PDF, select **Resume this PDF after a restart** before conversion to keep progress across restarts. The original and recognized text are stored unencrypted on this device. Open **History** to continue. Completion or deletion clears the recovery copy. Unfinished copies expire after seven days and are removed on startup or when History opens. Recovery is off by default. A retry reuses successful OCR and keeps the previous result if one exists. Review the detected document type, text and table headings against the original.

Use **Save to local library** to keep a local copy with its linked images. Search by title, text or date. Export Markdown, Word, HTML or plain text. For PDF, choose **Save as PDF** in your print dialog. Help offers an optional daily update check.

**Compare PDF pages** · Use **Compare original** to jump to a PDF page. Over ten pages, it opens a single page by default. Choose **Show all** to scroll through the document. Select a table in **Quality report**, then **Full page** to see its surroundings. Review column order and table joins against the source.

**Reopen a conversion ZIP** · Drop the entire DocuMind ZIP onto either workspace or open it in the offline editor. Pick a document by its original name and number. This opens a separate note with its linked images. To resume a review with the original PDF and checks, use History while the service is running. Keep the original ZIP for reports.

**Read small text** · In Compare original, open the region tool and zoom up to 800%. Drag to select, use the arrow keys to move the selection and Shift + arrows to resize. Press 0 to reset the zoom.

**Check a code or a missing space** · In image proofreading, compare the current text and the preview. The ␣ symbol marks a space in the preview only. For a possible gap before digits, choose **Insert space**, check capitalization, then apply the change to this occurrence. Keep the original if the mixed letters and digits are intentional.

**Move a picture** · In the visual editor, use **Move image up** or **Move image down** on a standalone local image. With either button focused, press Alt + Shift + ↑ or ↓. Inline images and ambiguous block boundaries stay in place. You can undo a move.

**Printing wide tables** · Choose **Print / Save as PDF** to print wide numeric tables in column groups. Each group repeats the row names and shows the original column numbers. This requires unique row names and compact values. Other tables wider than 12 columns print one record at a time, four fields across. Markdown and HTML keep the original table.

**Review a flagged line** · Open **Review OCR text** to see an enlarged source line when its location is unique. Choose **Read line again** to compare local readings. The field edits the highlighted token only. Check important amounts and identifiers before saving.

**Continue a review** · Save even if all you did was choose **Keep original**. Reopen the conversion in History before exiting the service. If two windows edit the same file, compare both versions and download your edits. Separate changes can be merged in the editor. Save again to update the ZIP.

**Arrows and tables** · In structured local OCR, inspect a suspected arrow against its printed line before applying the change. In an editable table, Tab and Shift+Tab move across cells. Press F2 to cycle through differently formatted text in one cell.

**Page breaks and table editing** · Native PDFs can retain wrapped group headings, blank cells and accounting negatives across pages. A repeated transaction may look like a header, so verify joins in the quality report. In direct editing, use the row and column controls or Alt + Shift + arrow keys to move rows and columns in regular Markdown tables with outer pipes. Column alignment moves with the column.

**Check a number** · Open **Compare original → Read selection**. Drag over the original image, run the local check and compare the readings. Select the text in Markdown, preview the change, then confirm and save. macOS compares Apple Vision and RapidOCR. Windows uses RapidOCR at two scales. A single result may appear if only one pass reads the selection. Agreement can still be wrong.

**Charts and tables** · In structured local OCR, review printed numbers on supported vertical bar charts. Suggestions require matching reads at two scales and a unique original text block. Numbers are never inferred from bar height. In the visual editor, paste a rectangular range from a spreadsheet and confirm before overwriting filled cells. Merged and multiline cells need manual review.

For a scanned page or screenshot, try **Auto** with structure enabled. On a clearly ruled table, open **Quality report → Check table** to compare the table with its original image. Check blank cells, prices and merged headers. In notes, pasting mixed text and images can preserve their positions when the clipboard includes a matching local attachment or embedded image. If the order is ambiguous, attachments follow the text. DocuMind does not fetch remote images.

Local full-page PDF scans can exceed 100 images, up to 300 images total with at most 100 embedded images. Above 100 images, rendered scan pages must fit in 256 MiB. The 30 MB file limit, six-minute timeout and 100-image limit for external recognition still apply.

## Choose an engine

- **Windows x64** · RapidOCR   /   **macOS arm64** · Apple Vision
- **Local model** connects to a running compatible service such as Ollama or LM Studio. The interface was tested with a mock server.
- **Cloud and custom** options include OpenAI, Cloudflare, Claude, Gemini, DeepSeek, Grok and compatible APIs. Request formats were tested with mocks. Live credentials have not been verified. Use **Test image recognition** with a vision model. Text-only models cannot perform OCR.

See [provider setup](docs/providers.md) before sending images to another service. External OCR sends images or rendered pages to the chosen endpoint and may incur charges. Keys are temporary by default. You can explicitly save one in the system key store and select it again in Models. Only process trusted files.

## Keep your results

The ZIP maps files through `manifest.json`. Each successful numbered folder contains `document.md`, `report.json` and any images in `assets/`. Keep these paths together. Download before stopping the service. Delete individual jobs in **History**. A normal shutdown with Control+C clears temporary results. Opted-in recovery copies of unfinished PDFs remain on this device. A crash may leave temporary files.

## Desktop app

Windows users should keep the console open and quit with Ctrl+C. On Mac use the menu bar. The Windows installer is unsigned and the Mac app is ad hoc signed without notarization.

[Installation](docs/installation.md) · [Providers](docs/providers.md) · [FAQ](docs/faq.md) · [Architecture](docs/architecture.md) · [Security](SECURITY.md) · [Development](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)
