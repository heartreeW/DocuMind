# Architecture

FastAPI serves the Vite build and API on 127.0.0.1. The desktop app uses port 8765. The Mac source launcher checks ports 8766–8768 for a matching build or a free port. Each process owns its session history and temporary directory. Browser preferences are scoped to the origin.

| File | Responsibility |
| --- | --- |
| [main.tsx](../main.tsx) | React workspace, queue, progress, preview, settings and downloads |
| [quick.tsx](../quick.tsx) | Local quick start, shared Markdown editor controls and preview |
| [preview.tsx](../preview.tsx) | Deferred Markdown preview, tasks and inline pictures |
| [visual.tsx](../visual.tsx) | Visual note editing of literal text ranges and regular GFM tables |
| [pictures.tsx](../pictures.tsx) | Browser-local pictures and on-demand local OCR |
| [portable.ts](../portable.ts) | Shared text and single-note ZIP limits, validation and export |
| [backup.ts](../backup.ts) | Checked draft archives and copy-only recovery |
| [folder.ts](../folder.ts) | User-selected local folders and verified snapshots |
| [clipboard.ts](../clipboard.ts) | Optional formatting for pasted selections using an inert HTML fragment |
| [drafts.tsx](../drafts.tsx) | Browser-local note drafts with revision checks and recovery |
| [versions.tsx](../versions.tsx) | Manual note history, read-only local previews and copy-only recovery |
| [notes.tsx](../notes.tsx) | Offline text editor bundled by `npm run notes` |
| [proofread.tsx](../proofread.tsx) | Per-occurrence OCR corrections against initial UTF-16 positions, before manual edits |
| [review.tsx](../review.tsx) | Side-by-side comparison, editor and quality report |
| [inspection.py](../inspection.py) | Local inventory and OCR recommendation |
| [fidelity.py](../fidelity.py) | Reading order, language, terminology and number checks |
| [languages.json](../languages.json) | Shared UI and generated document labels |
| [server.py](../server.py) | Request checks, upload validation, job lifetime, worker supervision and ZIP export |
| [convert.py](../convert.py) | PyMuPDF pages, MarkItDown Office parsing, OpenPyXL formulas and image processing |
| [provider.py](../provider.py) | Endpoint validation, image probe and provider request formats |
| [vision.m](../vision.m) | macOS Vision text recognition |

## Job lifecycle

1. Queueing a file sends it to the local `/api/inspect` endpoint for a temporary inventory with a 30-second timeout. Conversion posts the files and configuration to `/api/jobs`. Both endpoints check sizes, filenames, image decoding, PDF signatures and Office containers. External engines are probed when a file first needs them.
2. Up to two jobs run at once. Each processes files in sequence using a separate Python subprocess per file. Configuration travels over standard input. Status lines return over standard output.
3. The UI consumes server-sent events at `GET /api/jobs/{id}`. If the stream disconnects, it queries the existing job at `GET /api/jobs/{id}/status` with a bounded retry delay. No files or credentials are resubmitted. HTTP 404 ends recovery because the job is no longer available. A failed file can coexist with successful exports. The file worker’s input directory is removed during cleanup.
4. The server writes a manifest, numbered export folders and a ZIP. `GET /api/history` lists the current session. `DELETE /api/jobs/{id}` cancels active work and removes that job. The session holds up to 15 jobs.

5. Saving a completed document sends the text and revision to `PUT /api/jobs/{id}/{number}/document.md`. Outdated revisions return HTTP 409. Saving refreshes the ZIP and records the revision in the manifest and report. Checks describe the original conversion.

## Localization

Indices are shared across the frontend, workers and saved language preferences. Preserve the order zh-CN, en, ja, fr, it, de, zh-TW. Add new languages at the end. Display order is independent. Check placeholder substitution, especially `{host}`, and page labels when adding a locale.

## Recovery and ranges

The upload configuration can include `pageRanges`, aligned with its file list. Each entry is null or a list of one-based physical PDF pages. A worker validates the selection against the actual file and sorts and deduplicates it. The inventory in the queue describes the whole file. The report describes only the selection.

`POST /api/jobs/{id}/pause` requests a stop at a page boundary for a single local PDF. The worker caches nonempty local OCR results by image content and physical page number. `POST /api/jobs/{id}/resume` rebuilds layout and anchors while reusing matching image reads on the same page. A partial result remains available under its original ID. By default checkpoints live for one service session. Cloud jobs never retry this way.

A user can opt in with `saveProgress: true` for a single local PDF. The server saves the source and a limited local settings record with a per-job OS file lock. Recovery ignores any model or credential fields. A scoped cache stores the OCR text and layout. On restart the server validates the PDF checksum, and a worker verifies each cache entry before reuse. Damaged cache entries trigger a fresh local read. Checksums detect accidental corruption. They do not authenticate the local user. Each job is scoped to an application data directory under the user's home. There are at most 15 recovery slots. No recurring task or cloud transfer is involved.

### Scanned tables

The local structured conversion path checks grayscale pixels against OCR box centers. A single evenly ruled grid must have at least three columns and three rows, including its header. Interrupted dividers, ambiguous positions, low contrast and unsupported geometry can leave the page in ordinary OCR order. A text box spanning multiple cells can trigger a bounded local re-read. Additional reads share a budget of 48 per document and use the PDF checkpoint cache when enabled. The source image and initial OCR text remain available in the conversion output. Competing numeric groups prevent a row replacement.

For an aligned strip of illustrated panels above a verified table, two different local crops must agree before adding a missing alphabetic label. Existing words stay in place within their own panel. The quality report stores normalized crop geometry and a header anchor. If an edited table cannot be matched uniquely, the reviewer can still see the source region.
