# Frequently asked questions

### Can I work offline?

Use Automatic, Source fidelity or Local only. Cloud engines require connectivity. A local model needs a running server with a model already available.

### Why does the page show an older interface?

The installed app uses port 8765. The Mac source launcher opens a separate tab on ports 8766–8768. Use the tab opened by the launcher. Download your results before quitting an older process.

### Where are my notes?

Open **Quick mode → Restore draft** in the same browser profile at the same address. The desktop app, the source launcher and the standalone HTML page can have separate storage. The standalone editor can also depend on the file path and browser. Private browsing or clearing site data may remove drafts. Download important notes as MD or use MD + images for notes with pictures. Disabling autosave does not erase existing drafts.

### How does the visual editor save my changes?

The source preview has a Visual editor in notes. Click text or a cell to edit it. Press Esc before leaving a field to cancel its edit. Add a paragraph or a new table at the end with the controls below the note. Full rectangular tables with an outer pipe on each line also support adding a row or column. Use Split view to change code, link destinations and complex formatting. To place a picture at a particular cursor position, paste it in the Markdown pane. Visual mode appends pictures at the end.

Undo and redo keep recent text edits in memory only while this note is open. They do not restore deleted drafts. Starred drafts appear first in Restore draft. Search matches all entered words anywhere in a title or body. Clearing a filter shows the full list again.

### Why is the spreadsheet value different?

Review the cell reference, formula, cache, inputs and calculated value in the report. A direct ratio such as `185 / 215` is stored numerically and displayed using supported percentage formatting. Unsupported formulas with no cached result may appear as formula text.

### Why are the images missing from my Markdown viewer?

Download the ZIP and extract it. Keep each document next to its assets folder. Check that image extraction was enabled. Image placement follows parser order. Floating objects and complex layouts can differ.

### How do I free a slot?

Open History and delete an unneeded job after downloading it. Closing the browser tab alone does not stop the service. A normal server shutdown clears the entire session.

### Can I use another provider?

See [engine setup](providers.md). Test the exact model and endpoint. A text-only model cannot read the image challenge.
