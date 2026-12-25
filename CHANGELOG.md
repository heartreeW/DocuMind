# Changelog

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
