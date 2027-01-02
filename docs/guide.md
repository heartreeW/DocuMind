# Getting started with DocuMind

[简体中文](guide.zh-CN.md) · [Project home](../README.md)

Start with a one-page PDF that contains a picture and a few numbers. By the end of this exercise, you will have an editable Markdown note that you can reopen with its pictures. You can complete the exercise locally without an account or API key.

This guide covers [DocuMind v0.6.0](https://github.com/heartreeW/DocuMind/releases/tag/v0.6.0), build 33. For longer files, see [review and recovery](#5-review-and-recovery).

## 1. Open the app

- On **Windows x64**, run [Setup](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-Windows-x64-Setup.exe).
- On **Apple silicon**, open the [DMG](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-macOS-arm64.dmg), drag DocuMind into Applications and launch it.
- For writing only, open the [offline HTML editor](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/DocuMind-Notes.html) in your browser. PDF conversion and screenshot OCR require the desktop service.

The Windows installer is unsigned. The Mac app is locally signed and has not been notarized. Use the project release page and check the [SHA-256 values](https://github.com/heartreeW/DocuMind/releases/download/v0.6.0/SHA256SUMS.txt).

The interface starts in English. The top-right menu also offers Simplified and Traditional Chinese, Japanese, French, Italian and German. Switching languages leaves the source text unchanged. If you see a queue and recognition settings, select **Quick mode**.

![Quick mode with file and note entry points](../assets/screenshots/quick-en.png)

## 2. Convert your first document

1. Drop the PDF onto **Quick conversion**. Conversion starts automatically.
2. Open **Preview**. Check that headings, paragraphs, lists and images appear. Markdown is plain text with formatting marks. The preview shows how those marks will render.
3. Open **Compare original** to check reading order, headers, amounts and units. Visit **Quality report** for possible issues. Check important numbers even when nothing is flagged.
4. In **Edit**, make corrections and press Ctrl+S or ⌘S, or click **Save & update ZIP**. **Download the result before quitting.** The local service clears temporary jobs on shutdown.

No PDF handy? Take a screenshot of these lines and paste it on the home page. Check the leading zeros, minus sign and decimal points.

```text
Order ID    A-00108
Subtotal     128.50
Discount     -12.50
```

On the home page, pasting a screenshot starts recognition. In a note, pasting inserts the original picture. Select **Read text** when you want a transcription.

## 3. Keep a copy you can reopen

| What you need | Choose | How to use it |
|---|---|---|
| Text only | Download MD | Open in a text editor. Local images are linked, so keep their files separately. |
| One note with pictures | MD + images | When pictures are linked, reopen the ZIP directly from the home page. |
| The entire batch and reports | Download ZIP | Keep the archive. Extract it and open each numbered folder's `document.md` alongside its `assets/` folder. |
| Multiple browser drafts | Restore draft → Back up listed drafts | Saves current drafts with linked images. Use Import backup to add copies. |

**Moving to another browser?** Clear any filters if you want every draft. When the listed drafts include a manually saved version, **Back up with history** appears. Choose it to include those versions and their images. Check the counts before confirming. Open **Import backup** in the destination browser, then check a restored note’s version history before clearing the old browser. Backups are unencrypted. An earlier version can contain sensitive material you deleted later.

Before closing the job, open DocuMind in another tab and reopen the single-note ZIP. Check that your corrections and pictures are there. In Obsidian, copy the extracted Markdown and its assets folder together into the same directory.

## 4. Choose a workflow

Start with automatic conversion. For more control, switch to **Full workspace**, add files, choose a mode and start conversion.

| Input | How DocuMind helps | What to check |
|---|---|---|
| PDF, contract or paper | Uses embedded text where available and OCR for scanned pages. Fidelity mode limits extra image transcription. | Column order, footnotes, dates and clause numbers |
| Scan or screenshot | Apple Vision on Mac and RapidOCR on Windows work locally without a key. | 0 versus O and 1 versus lowercase l |
| Word or PowerPoint | Places pictures in parsing order | Floating objects, captions and text boxes |
| Excel | Produces editable Markdown tables | Merged headers, calculated values, leading zeros and blank cells |
| Diagram or infographic | Keeps the picture for comparison. Optional AI can describe visual content. | Arrow direction, legends and values |

![File queue and recognition options](../assets/screenshots/workspace-en.png)

### Optional AI features

Choose a provider in the model settings. Enter the key and any required endpoint, fetch the model list or type a model ID, then test image recognition with an image-capable model. An empty list can indicate a missing key, an incorrect endpoint or restricted access. A model that supports chat may only accept text.

External services may receive images and charge for requests. Keep sensitive files in local mode. See [provider setup](providers.md).

## 5. Review and recovery

When several items are flagged, open **Review OCR text → Review list**. Search by text, page or image name and select an item to jump to it. For invoices, try **Pending numbers and IDs**. In the review panel, turn on **Numbers and IDs first** to work through these items before other text. Always check amounts against the original, including unflagged values.

### Check a single occurrence

If the image reads `Office 401` and OCR returned `Office401`, open **Review OCR text**. When a spacing issue is flagged, select **Insert space**. The preview shows a space as ␣. Check the result and choose **Change this occurrence**. If the code really is continuous, choose **Keep original**. Save and download your work.

For small print, open **Read selection** in **Compare original**. Zoom in and drag across one line or number. Use the arrow keys to move the box, Shift + arrows to resize and 0 to reset zoom. Click **Read locally** and verify the result against the image. Highlight the target in Markdown, choose **Preview change**, then **Replace selection**. A cursor alone inserts text and can duplicate the original.

### Process selected pages

Add one local PDF in the full workspace. Enter `2-4, 8` for pages 2, 3, 4 and 8. To resume after a restart, enable PDF recovery before conversion and return through **History**. Recovery is off by default. Enabling it keeps an unencrypted local copy of the file and progress. Unfinished copies older than seven days are cleared at startup or when opening History.

### Reopen a batch and keep writing

Open the complete conversion ZIP directly. Pick a document by filename and number, especially when names repeat. It opens as an independent note with linked images. To continue checking against the original PDF, open the job in **History** before shutting down the service.

Use **Save to local library** for Markdown and linked images. Keep the original PDF separately. Find notes by title, body or date. Use **Visual editor** for headings, lists and regular tables, or **Split view** for complex formatting. Export as Markdown, Word, HTML or plain text. To make a PDF, choose Save as PDF in the system print dialog.

## Troubleshooting

- **Missing images?** Enable image export, download the note with pictures and keep the relative `assets/` path intact. Preview blocks remote images.
- **Missing drafts?** Check the browser, profile and address. The desktop app normally uses port 8765 and the Mac source launcher uses 8766. Back up drafts before switching browsers or clearing site data.
- **Old readings still in the report?** Reports retain the initial readings. Open the downloaded Markdown to verify the edited result.

[More answers](faq.md) · [Installation](installation.md)
