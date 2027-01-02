# Frequently asked questions

[Install DocuMind v0.6.0](installation.md) · [User guide](guide.md) · [中文图文教程](guide.zh-CN.md)

### Can I work offline?

In the desktop app, use Automatic, Source fidelity or Local only. The standalone HTML editor lets you write notes and reopen conversion ZIPs offline. Image recognition and document conversion require the desktop service. Cloud engines require connectivity. A local model needs a running server with a model already available.

### Why does the page show an older interface?

The installed app uses port 8765. The Mac source launcher opens a separate tab on ports 8766–8768. Use the tab opened by the launcher. Download your results before quitting an older process.

### Where are my notes?

Open **Quick mode → Restore draft** in the same browser profile at the same address. The desktop app, the source launcher and the standalone HTML page can have separate storage. The standalone editor can also depend on the file path and browser. Private browsing or clearing site data may remove drafts. Download important notes as MD or use MD + images for notes with pictures. Disabling autosave does not erase existing drafts.

### How does the visual editor save my changes?

Open a note and choose **Visual editor**. Click text or a cell to edit it. Press Esc before leaving a field to cancel its edit. Add a paragraph or a new table at the end with the controls below the note. Full rectangular tables with an outer pipe on each line also support adding a row or column. Use Split view to change code, link destinations and complex formatting. To place a picture at a particular cursor position, paste it in the Markdown pane. In Visual editor, select a block before pasting. The marker shows where the image will go. With no marker, the picture goes at the end. You can move standalone local pictures up or down.

Undo and redo keep recent text edits in memory only while this note is open. They do not restore deleted drafts. Starred drafts appear first in Restore draft. Search matches all entered words anywhere in a title or body. Clearing a filter shows the full list again.

### Can I go back to an earlier draft after closing the editor?

Wait for the draft to save and use **Version history → Save version** before making a large change. Autosave updates the current draft. Only the versions you save manually appear in the history. The limit is 10 per draft, subject to available browser storage.

Open the same draft, expand **Version history** and choose **Preview**. A note over 1 MiB opens as Markdown text in this preview. **Restore as copy** opens a new draft with its own images and the same category. The current draft keeps its history. If you delete a draft, all of its versions are removed too.

### How do I move my drafts and saved versions to another browser?

1. Open **Restore draft**. Clear filters to include every draft, or filter to back up only the listed notes.
2. Choose **Back up listed drafts** for current notes, linked pictures, categories and stars. If any listed note has saved versions, **Back up with history** also appears. Choose it to include those versions and their pictures.
3. In DocuMind v0.6.0 on the destination browser, use **Import backup**. This adds copies alongside your existing drafts. Verify the restored text, pictures and version history before clearing the original data.

Both ZIP formats are unencrypted. Older versions may contain deleted sensitive information. Store the backup privately. If the archive exceeds the 128 MiB limit, filter the list and back up smaller groups.

Use the folder menu next to a draft to create or choose a category. Moving the last note out of a category removes that category from the menu. Search includes category names, titles and text.

### Why does the result flag a word more than once?

**Review OCR text** walks through each occurrence. An image description and a matching heading can have separate entries. Check the highlighted text against the picture. A name such as “Al” may be correct. **Keep original** leaves it alone. **Change this occurrence** uses the text in the box, which you can edit. Use the arrows to go back and undo an individual decision. Save your changes before downloading.

For multiple findings, open **Review list** and search by text, page or image name. **Pending numbers and IDs** filters the list. **Numbers and IDs first** in the review panel prioritizes those checks. Always verify important amounts and codes against the original.

The guide covers up to 5,000 occurrences. **Save & update ZIP** also records decisions to keep the original. Reopen the job from History while the local service is running to resume. A free-form edit temporarily hides the guide. Saving retains checks on unchanged lines before and after the edited area if they still match. Checks inside an ambiguous or changed area may disappear. Download the document before closing the service.

When a second window has saved changes, compare both texts and download your Markdown before discarding edits. For separate changes, preview the merge, open it in the editor, then save. Overlapping edits require manual comparison. The Markdown download contains text only. Keep a ZIP for images.

For structured local scans, the guide can also flag a horizontal arrow that may be missing from the OCR line. Check the direction and both labels. If the location is uncertain, place the cursor in the input or select the character to replace and choose **Insert**. The preview changes first. Confirm the edit to change the document. A repeated line, a table cell or a faint mark may have no hint.

The quality report retains the initial readings. If local OCR fails, download any results you need before restarting the app. Try a clear single-page image using local recognition. The image test in Models checks the selected provider and may incur charges. An empty reading means the engine ran but found no text.

### Why do some PDF images appear together?

A scanner may split a page into horizontal strips, even through a word. Automatic, Source fidelity and Local only can render adjacent wide strips as one image for local OCR. The header and footer remain selectable text. To extract the individual images, choose custom mode and enable image extraction. Separate illustrations with gaps stay separate. Always check the original if a page mixes text layers and scans.

Two-column reading order is applied only to aligned paragraphs. Tables, images and wide separators divide a page into sections. Complex diagrams and rotated text can still need manual review.

### Why is the spreadsheet value different?

Review the cell reference, formula, cache, inputs and calculated value in the report. A direct ratio such as `185 / 215` is stored numerically and displayed using supported percentage formatting. Unsupported formulas with no cached result may appear as formula text. DocuMind supports common masks such as `000000`, `#,##0.00`, `0.0%`, `yyyy-mm-dd` and `hh:mm`. Complex custom and locale-specific formats can fall back to the stored value. Check the workbook before relying on displayed precision.

### Why are the images missing from my Markdown viewer?

Open a DocuMind conversion ZIP in either workspace or the offline editor. Select a document by number and name to open it with its linked pictures. A batch can contain up to 20 documents and 512 MiB uncompressed. Each selected note supports 10 MiB of UTF-8 text and 1,000 images, up to 110 MiB combined. Keep the original ZIP for the other documents and reports. The reader supports stored and deflated ZIP32 files. Encrypted, split and ZIP64 archives are unsupported. Use Import backup for draft backups.

For use with another editor, download the ZIP and extract it. Keep each document next to its assets folder. Check that image extraction was enabled. Image placement follows parser order. Floating objects and complex layouts can differ.

### How do I free a slot?

Open History and delete an unneeded job after downloading it. Closing the browser tab alone does not stop the service. A normal shutdown clears temporary conversion results. Only PDFs explicitly saved for restart retain their recovery data.

### How do I continue a long PDF after quitting?

In the full workspace, add just one PDF and choose local recognition. Before starting, select **Resume this PDF after a restart**. You can now pause during conversion and resume from History after restarting the service. After an unexpected shutdown, the application rebuilds the layout, reusing saved successful OCR where possible. It does not restore unsaved edits. If a second copy of the application still has this PDF open, use that copy to continue.

Recovery stores the PDF and recognized text unencrypted in the current user account. Do not enable it on shared computers or for sensitive files. Successful completion and deletion clear this copy. Unfinished copies expire after seven days, checked at launch or when you open History. To remove a damaged entry, delete it in History and reselect the source.

### Can I use another provider?

See [engine setup](providers.md). Test the exact model and endpoint. A text-only model cannot read the image challenge.
