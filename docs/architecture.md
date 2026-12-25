# Architecture

A single FastAPI process serves both the Vite build and the API on 127.0.0.1 port 8765. The browser holds the pending queue. The Python process owns session history and a temporary working directory.

| File | Responsibility |
| --- | --- |
| [main.tsx](../main.tsx) | React workspace, queue, progress, preview, settings and downloads |
| [languages.json](../languages.json) | Shared UI and generated document labels |
| [server.py](../server.py) | Request checks, upload validation, job lifetime, worker supervision and ZIP export |
| [convert.py](../convert.py) | PyMuPDF pages, MarkItDown Office parsing, OpenPyXL formulas and image processing |
| [provider.py](../provider.py) | Endpoint validation, image probe and provider request formats |
| [vision.m](../vision.m) | macOS Vision text recognition |

## Job lifecycle

1. The client posts multipart files and configuration to `/api/jobs`. Non-Apple OCR is probed before conversion. The server checks sizes, filenames, image decoding, PDF signatures and Office containers.
2. Up to two jobs run at once. Each processes files in sequence using a separate Python subprocess per file. Configuration travels over standard input. Status lines return over standard output.
3. The UI consumes server-sent events at `GET /api/jobs/{id}`. A failed file can coexist with successful exports. The file worker’s input directory is removed during cleanup.
4. The server writes a manifest, numbered export folders and a ZIP. `GET /api/history` lists the current session. `DELETE /api/jobs/{id}` cancels active work and removes that job. The session holds up to 15 jobs.

## Localization

Indices are shared across the frontend, workers and saved language preferences. Preserve the order zh-CN, en, ja, fr, it, de, zh-TW. Add new languages at the end. Display order is independent. Check placeholder substitution, especially `{host}`, and page labels when adding a locale.
