# Changelog

## v0.6.0 · build 33

- Search flagged OCR text by context, page or image name. Prioritize numbers and IDs and decide each correction against the original.
- Zoom in on a scan, compare local readings and save your review progress. Select PDF pages or opt into local recovery for unfinished conversions.
- Reopen conversion ZIPs, choose a document and edit a copy with its linked images. Print wide tables and export Markdown, Word, HTML or plain text.
- Choose **Back up with history** to include saved versions and their images. The default backup still covers current drafts only. Keep unencrypted backups private.

可按文字、页码或图片名查找 OCR 疑点，优先核对数字与编号。扫描件支持放大、框选复读和逐处确认。长 PDF 支持指定页码和可选的本机恢复。打开完整 ZIP 可选取一篇图文继续编辑。草稿备份可选包含历史版本及图片。备份未加密，请妥善保管。

Windows installers are unsigned. The Apple silicon app is ad hoc signed without notarization. Windows 安装包未签名，Apple 芯片 Mac 应用仅有本地签名，未经公证。

## v0.6.0-dev.13 · build 32

- Reopen a conversion ZIP as a note from either workspace or the offline editor. Choose by document number and filename. Read the selected Markdown and linked images locally, checking their sizes and CRCs.
- Zoom and pan the original, adjust the selected region with the keyboard and repeat a reading without shifting the source page.
- Compare similar characters against other glyphs on the same line to reduce unnecessary review prompts. Preserve the original transcription.

完整任务 ZIP 可在两个工作台和离线编辑器中打开。选择一篇即可继续编辑正文和图片。框选时支持放大、平移和键盘微调。利用同一行的字形减少多余提醒，保留原始识别文字。

## v0.6.0-dev.12 · build 31

- Check letter and digit shapes against the source line. Flag likely missing spaces and review ambiguous trailing letters on Mac. Keep OCR text intact until the user confirms a correction.
- Preview differences in codes and amounts. Insert a space into the correction field without changing the document.
- Move standalone local pictures up or down in the visual editor, with keyboard control, undo and ZIP preservation.
- Exercise the installed OCR engines on blurred labels and intentional lookalikes. Include PDF shadow and spacing checks in source launcher change detection.

校对图片文字时可预览字母、数字和空格的变化。可疑编号只提示核对，确认后才改动原文。直接编辑时可上下移动独立原图，支持快捷键、撤销和图文包导出。源码启动器会检查图片阴影与空格识别模块的更新。

## v0.6.0-dev.11 · build 30

- In the visual editor, insert images after a selected paragraph, heading, quote, list or table. A line marks the position. With no reliable target, the image goes at the end.
- Print wide numeric tables in compact column groups with repeated row labels and original column numbers. Use the existing record layout when labels or fields are ambiguous.
- Preserve consecutive blanks and aligned two-level headings in supported borderless PDF tables. Conflicting units still prevent automatic joins.
- In automatic local conversion, skip OCR for verified drop shadows behind native PDF labels. Preserve the original images and positions.

直接编辑时，图片插入标记线所在位置。数字宽表打印可按列分组，每组保留原行名和列号。原生 PDF 无框表格增加连续空值和双层表头识别。自动模式跳过符合条件的标签阴影，保留原图和原文。

## v0.6.0-dev.10 · build 29

- Print tables wider than 12 columns in groups of four fields per line. Keep column numbers and full headings, repeat short labels and keep short numeric series and arrow sequences together where space permits. Markdown stays unchanged.
- Carry currency and percentage units across blank pages of a continuing PDF table. Keep conflicting units separate, preserve repeated transactions and avoid duplicating merged amounts. Recover an isolated missing numeric cell in a borderless table only when surrounding rows and positions agree.
- Compare character shapes within the same line at two contrast levels. Reduce unnecessary checks for printed zeros and offer additional identifier corrections for review. No automatic change to the original reading.
- Check real Chrome A4 and Letter PDFs and exported HTML, Word and text tables in both installer builds.

打印超过 12 列的宽表时，按原行分组，每排四个字段。短数字序列和流程箭头尽量同页显示。跨页表格在中间一页金额为空时仍核对前页单位。修复合并金额重复，并保留位置明确的无框表空格。编号校对会比对同一行的字形，减少多余提醒，修改前仍需确认。

## v0.6.0-dev.9 · build 28

- Check paper and contract evidence across selected pages. Separate blank dividers from scans and flag visible text over a full-page hidden OCR layer.
- Review possible horizontal arrows in local structured OCR. Compare the source row and preview the edit before confirming. Keep numbers and ambiguous positions out of replacement suggestions.
- Keep Word continuation rows aligned under wrapped or italic headings. Avoid copying merged currency and percentage amounts across Word and Excel headings.
- Use Tab and Shift+Tab to move between table cells. Use F2 or Shift+F2 for separate text runs within the same cell. Code-only cells show a read-only hint.

长文档分类覆盖所选页面。行内箭头可对照原图再确认。修复 Word 表头换行后金额错列、Word 与 Excel 合并金额重复，以及表格连续录入时光标走错列的问题。

## v0.6.0-dev.8 · build 27

- Keep both versions and all conflict actions readable in narrow windows in all seven languages. Highlight the edited area of each version against the last shared save and move the view to that area. Overlapping edits still require a manual decision.

修复多窗口冲突面板在窄屏上显示不全的问题。两份内容分别标出相对上次共同保存版本的改动区域，打开时自动定位，便于对照长文档。

## v0.6.0-dev.7 · build 26

- Save decisions, including **Keep original**, with the conversion. Resume the remaining OCR checks from History while the job is available. Compare changes from another window and preview a merge for independent edits.
- Avoid two false identifier corrections in the mixed-letter benchmark. Keep ambiguous codes for manual review.
- Protect the original draft and images if local storage fails. Preserve empty cells, line breaks, quotes and extra fields in text, HTML and Word exports.

保存后可从任务记录继续校对，保留原文也会记下进度。多窗口编辑遇到冲突时可下载自己的版本，互不重叠的修改可预览合并。修复编号误改建议、草稿图片读取失败后可能覆盖原稿和表格导出缺列问题。

## v0.6.0-dev.6 · build 25

- Keep repeated transactions and incompatible units from being mistaken for repeated headers or continuations. Read wrapped group labels on supported native PDF grids, including Chinese text, blank values and accounting negatives.
- Zoom to the source line of a uniquely located OCR finding. Reread it locally before changing the selected token. Improve visual evidence for identifier suggestions and preserve the first reading when fixing excess space after a sign.
- Insert, move and delete rows and columns in regular Markdown tables with outer pipes. Confirm before deleting filled cells and undo the change in a single step.

修复跨页时重复交易被当作表头删掉的问题。校对面板可放大原文行并在本机复读。直接编辑表格支持移动行列和删除前确认。

## v0.6.0-dev.5 · build 24

- Reread a selected image or PDF area locally. Compare two readings when available, preview an insertion or replacement, and undo it before saving. The Mac build now includes RapidOCR alongside Apple Vision.
- Restore isolated vertical arrows in supported scans and review printed values on ruled vertical bar charts. A proposal requires matching local reads and a unique source block. Chart numbers only change on confirmation.
- Paste rectangular spreadsheet ranges into the visual editor. Choose headers, confirm overwrites and undo the paste in one step. Ambiguous cells are left for manual review.

可框选原图进行本机复读，预览并确认修改。部分扫描件支持还原上下箭头、核对柱状图数字。直接编辑可批量粘贴表格，覆盖前提示，整次粘贴可撤销。

## v0.6.0-dev.4 · build 23

- Restore a clearly ruled table from local OCR on screenshots or scans. Check the original crop from the quality report. Preserve the first reading and reject ambiguous placements or conflicting number groups.
- Keep a label, heading and caption together on supported horizontal PDF cards. On scans with a verified table, recover missing labels above it only when two local crops agree.
- Keep matched clipboard images between surrounding paragraphs in the editor. Ambiguous file attachments still follow the text. Remote images stay offline.

扫描表格支持从质量报告对照原图。改进了并排卡片的阅读顺序，混合粘贴可按文字位置放入匹配的本地图片。图片识别仍可能出错，金额和编号请核对原件。

## v0.6.0-dev.3 · build 22

- Opt in per local PDF to recover progress after restarting the service. The source and OCR data stay unencrypted on the device. Recovery copies are deleted on completion or removal, or collected at startup or in History after seven days. Preview downloads finish before job cleanup.
- Preserve merged Word columns and hierarchical Excel headers. Keep currency signs, accounting negatives and available array formulas. Avoid joining separate annual PDF tables.
- Check spacing in short identifiers against the original image. On Windows, supported glyph alternatives remain review suggestions. Markdown hard line breaks no longer prevent repeat-line review.
- Keep both text and local images when pasting mixed content into notes. Images follow the pasted text. Undo and redo work across source and visual views.

单份本地 PDF 可选择跨重启恢复，默认关闭。修复了 Word 纵向合并导致的错列、Excel 多级表头及金额显示、PDF 跨年度误拼、混合粘贴丢字和撤销后选区错位等问题。编号校对以原图为依据，可疑数字仍由用户确认。

## v0.6.0-dev.2 · build 21

- Review local document classification, OCR omissions, repeated lines, and numeric discrepancies. Preserve original images and check complex headers against the source. Aligned borderless numeric tables are supported under conservative conditions.
- Select PDF pages and keep physical page numbers. Pause or retry a single local PDF before the service shuts down. Successful OCR can be reused while the layout is rebuilt.
- Edit tables, numbered lists and image descriptions. Add converted Markdown and linked images to the local library. Search by field and date. Export DOCX, HTML and text or use the print dialog for PDF.
- Opt in to system credentials and startup update checks separately. Improved startup checks prevent opening an unrelated service on a busy port. Public CI still uses ad hoc Mac signing and unsigned Windows builds.

本次开发版增加文档类型判断、重复行与数字校对、复杂表格、选页和本机识别恢复。可视化编辑、文档库与多格式导出支持日常笔记整理。系统凭据和启动时检查更新均需主动启用。当前构建仅供验证。

## v0.6.0-dev.1

- **Compare original** now opens PDFs over ten pages one page at a time. Choose a page, step forward or backward, expand a table crop, or return to the full document. If edits make a location ambiguous, the reader shows the source page and a notice.
- Read aligned two- and three-column sections independently. Numbered margins matching the current page can now sit between compatible table fragments. The original page counters are preserved.
- Local OCR can process more than 100 full-page PDF scans within the page, time and render limits. Embedded images and external recognition retain the 100-image limit.

长 PDF 可逐页对照，编辑后无法准确定位时会提示。支持同页双栏与三栏分段阅读，跨页表格可识别页边的对应页码。整页扫描 PDF 使用本机 OCR 时可超过 100 页，仍受页数、渲染体积与处理时间限制。

## v0.5.0

- Open **Models** in the full workspace to browse examples or load the model list for your provider. Search long lists, enter a custom ID and refresh without losing the selection.
- Check which models accept images. DocuMind distinguishes provider metadata, reference examples and successful image tests. Models without capability metadata remain available for testing. Loading a list sends no test images.
- See which text source was used for each transcribed image in **Quality report**. A successful conversion can include local OCR after an external request fails.
- The Windows installer is unsigned. The Apple Silicon app is ad hoc signed and has not been notarized. Back up drafts and download conversion results before closing the old version.

在完整工作台打开**模型中心**，可以先浏览示例，再用自己的密钥获取模型列表。模型按图片输入能力分组，标有「参考」的示例不代表账号已开通。点击**测试图片识别**可单独验证模型，可能产生费用。转换完成后，在**质量报告**中核对每张图片实际采用的文字来源。升级前请下载转换结果并备份草稿。

## v0.4.0

DocuMind starts new users in Quick mode. Convert a file locally or start a Markdown note. Open a conversion as a note, edit it visually, then save the Markdown and original pictures together. Existing users keep their workspace preference.

Before upgrading, download any conversion results you need and back up your drafts. Draft backups include current notes and linked images. Download historical versions separately. Windows installers are unsigned. The Mac app has a local signature and is not notarized.

### Changes since Beta 1

### 0.4.0-rc.3 (build 17)

- Preserve local pictures when inline Markdown links include a title, angle brackets or a leading `./`. Keep the edited Markdown unchanged in portable ZIPs.
- Restore the previous draft index if the browser aborts an image write. Retry saving without retyping or closing the current note.

### 0.4.0-rc.2 (build 16)

- Highlight the ZIP download when a conversion includes pictures. Reopen a single-note ZIP directly on the home page. Plain Markdown remains available separately.
- On Windows, recheck overlapping English detections on isolated lines using two crops. Keep the original reading if the checks disagree, including any change to digits.

### 0.4.0-rc.1 (build 15)

- On Windows, read adjacent OCR boxes left to right on isolated horizontal English lines. Keep the original segmentation when the image shows additional ink, multiple rows or a wide gap.
- Flag potential letter and digit mix-ups in OCR text for manual comparison with the source image. Preserve identifiers until the user edits them.
- Measure exact matches on 144 generated English line images in packaged application checks.

### PDF conversion and local notes

- Recover missing spaces on clear horizontal English OCR lines on Windows when both contrast checks agree on character positions. Keep digit sequences intact.
- Keep Markdown bytes identical across direct downloads, single-note ZIPs and batch archives on Windows and macOS.
- Show restored drafts immediately when importing a backup into an empty browser profile, including in the offline editor.

- Resume progress checks on the existing conversion after a connection drops. Report missing jobs after a restart and keep ZIP errors visible in history.
- Stage large uploads in chunks, enforce the 100 MiB aggregate file limit on the server and handle simultaneous cancellation from two tabs.
- Avoid duplicate text on single-image PDF pages with an invisible OCR layer in automatic and offline modes. Compare differing readings in the quality report. Faithful mode retains the existing text.
- Keep two-column paragraphs in order around indented headings, inline rules and detailed diagrams. Align numeric fragments with nearby labels in borderless PDF rows.
- Recover grouped headers and blank cells in ruled numeric PDF tables. Keep the original text when a column assignment is ambiguous.
- Group identical PDF warnings by page and show their counts while retaining individual image results.
- Read aligned two-column prose in separate sections around tables, headings, rules and images. Retain table navigation after reordering.
- Recognize contiguous scan strips below a native header as one body in local presets. Keep separate images in custom extraction mode.

- Review suspected OCR mistakes alongside the original image. Apply, keep or undo one occurrence at a time. Distinguish a local OCR engine failure from a successful read with no text.
- Preserve common Excel display formats for IDs, dates, times, thousands, fixed decimals and percentages. Escape backslashes and pipes in Markdown tables.

- Organize drafts by category, filter or sort the list and keep categories in portable backups.
- Save up to 10 manual versions per local draft, preview linked pictures, download older versions or restore independent copies. Roll back draft index changes on interrupted browser transactions.

- Reopen UTF-8 notes up to 10 MiB and portable bundles with up to 1,000 images. Pause initial preview for long notes and warn before exporting beyond the supported limits.
- Back up all or filtered drafts as a ZIP of standard Markdown folders. Verify the files and import as new drafts, preserving stars and pictures.
- Save verified folder copies and reopen them in browsers with local folder access. Prevent delayed focus changes from interrupting the next visual edit.

- Edit text, headings, tasks and table cells directly in notes. Append blocks or expand regular Markdown tables. Keep code and complex markup in split view.
- Undo and redo recent note edits during the current session. Search local drafts by title and body, pin favorites and protect images during concurrent changes to a draft.

## v0.4.0-beta.1

- Remember workspace choice, start new users in Quick mode, and retain the full workspace for returning users. Save standalone notes as local drafts with restore and deletion controls.
- Add Quick mode for direct local conversion, screenshot paste, and Markdown or plain text notes in seven interface languages.
- Format selected text and spreadsheet ranges, check off tasks in the preview, and export a single note with its linked images. Serve JPG page images in the preview.
- Open a single exported note ZIP for further editing and paste original screenshots into notes. Run local OCR on demand and check the text before inserting it below the picture.
- Build a standalone offline Markdown editor with `npm run notes`.
- Turn a conversion into an independent note and restore missing local images by selecting their original filenames.
- Match ruled PDF tables across consecutive pages and show the source region alongside the corresponding Markdown row. Joining is optional.
- Recognize large scanned bodies under a native header or above a footer in Source fidelity mode. Read well-separated parallel text columns from left to right.
- Flag possible letters inside numbers and show local and model values side by side when numeric checks fail.

## v0.4.0-dev.1

- Detect the source language offline for new Markdown labels. Allow manual selection without translating the body.
- Keep OCR headings, visual analysis and review reminders out of Markdown unless requested. Retain review evidence in the report.
- Recognize simple horizontal flows with visible arrows. Allow exports without image links or image assets.

## v0.3.0-beta.1

- Inspect files locally and choose Automatic, Source fidelity, Local only or AI enhanced. Advanced settings allow manual overrides.
- Compare OCR readings, flag number and wording changes and jump from a report to a source image or worksheet value.
- Edit Markdown alongside the source or live preview. Save changes to Markdown and ZIP with revision checks.
- Manage named model profiles and choose a preferred AI engine without storing credentials in the profiles.
- Run all Python tests and verify inspection, OCR, edits and downloads in desktop installer builds.

## v0.2.0-beta.2

- Install on Windows x64 with a per-user Setup executable and offline RapidOCR.
- Install on Apple Silicon from a DMG. Apple Vision remains the local engine.
- Test packaged OCR and ZIP output in GitHub Actions. Version tags trigger installer builds and a release with SHA-256 checksums.

## v0.2.0-beta.1

- Save named model profiles without API keys. Saving under an existing name updates it.
- Compare generated Markdown with PDF page renders, original images, Office paragraphs and worksheet values.
- Place images in document reading order or at worksheet anchors where supported.
- Bundle the Python runtime, Vision helper and browser UI in a local Apple Silicon menu bar app.

## v0.1.0-alpha

First local macOS preview. The version is displayed as **v0.1.0 Alpha** in project documentation.

- Convert PDF, DOCX, PPTX, XLSX and supported raster images to Markdown.
- Review a batch, follow progress, cancel a job and download individual documents or a ZIP with images and reports.
- Inspect Excel formula caches and direct division recovery records.
- Run Apple Vision locally or configure a vision endpoint. Live cloud credentials have not been tested.
- Switch between seven interface languages. English is the initial language.
- Add the DocuMind mark, favicon, macOS icon asset, screenshots, three README editions and developer guides.

Known limits include appended Office images, partial formula coverage and manual review of OCR. The alpha runs from source on macOS.
