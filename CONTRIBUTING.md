# Development guide

Start with the [installation guide](docs/installation.md) and [architecture](docs/architecture.md). Keep test documents synthetic. Avoid checking in uploaded files, model credentials, local environments or build output.

## Verify a change

```sh
npm run check
npm run build
.venv/bin/python -m unittest discover
```

With the local service running, run `.venv/bin/python smoke.py` to generate temporary samples and check for expected text in each output. Set `DOCUMIND_PORT` to match the server if needed. To supply your own samples, point the test at a dedicated directory containing exactly five files named `test.docx`, `test.pptx`, `test.xlsx`, `test.pdf` and `test.jpg`.

```sh
.venv/bin/python smoke.py /path/to/samples
```

The smoke test uses Apple Vision on macOS or RapidOCR on Windows and removes the jobs it creates. Check the image probe output, exported Markdown, asset paths and report warnings. Test the browser workflow on a narrow and wide screen. For provider changes, verify address rejection and mock formats before any live testing.

For the extended local conversion suite, run `.venv/bin/python check_samples.py` with the same server and port. It submits five batches of 20 generated files and removes its own jobs. The checks cover worksheet values, joined PDF tables, image and scanned-page OCR, Word and slide text. The samples are variations on controlled templates. Track representative real documents and platform results separately.

Run `node smoke-models.cjs` with Playwright Core and Chrome to check model selection, capability groups, connection changes and failure recovery in seven languages. The browser test intercepts provider requests and needs no API keys.

For long PDFs, run `.venv/bin/python check_long_pdf.py` against a running server. It creates a 300-page text PDF and a 101-page scan, verifies page positions and exports, then removes its test jobs.

Run `node smoke-pages.cjs` with Playwright Core and Chrome against the local server. Set `DOCUMIND_PYTHON` to the project Python executable. The test generates a twelve-page PDF with repeated table rows, verifies page navigation after edits and checks all seven locales. It deletes its own job.

Run `node smoke-proofread.cjs` in the browser test environment to verify single-occurrence corrections, undo, reset, save and stale positions. This test uses a synthetic conversion response so the ambiguous words are deterministic.

For Windows-only checks, a push to a `test/windows-*` branch runs the x64 installer workflow without publishing a release. Installed checks include local OCR across a scan seam, two-column PDF reading order, Markdown saves and representative PDF, XLSX, DOCX and PPTX conversions. Keep samples synthetic. A hosted runner cannot verify desktop prompts or interaction on a user's machine.

## Release checklist

1. Update the release version in package.json and package-lock.json together. The Help panel reads the package version. Match AppVersion in packaging-app/windows.iss and the short version in bundle.sh. Increment CFBundleVersion.
2. Update [the changelog](CHANGELOG.md), all three README editions and relevant guides. Refresh screenshots with fictional content. Use [the SVG mark](public/logo.svg) for the web and [the icon](assets/DocuMind.icns) for macOS packaging.
3. Run the checks above and inspect the staged diff for secrets and personal files.
4. Create a local annotated tag matching the package version with a leading v. Publishing and licensing are separate decisions.

## Note editor checks

With a local service running, build the offline page using `npm run notes`. Run `node smoke-notes.cjs` in an environment with Playwright and Chrome. Set `DOCUMIND_PORT` if the service port differs from 8765. The test uses isolated browser contexts and synthetic notes to check first-run preferences, restoration, checklist and table edits, concurrent tabs, deletion, and unavailable storage.

Run `node smoke-picture-position.cjs` for image insertion after Markdown blocks, mixed paste, table navigation, undo, recovery and exact image bytes in the ZIP. Run `node smoke-visual.cjs` in the same environment to cover direct text edits, table expansion, image preservation, undo and redo, draft search and starring, concurrent deletion and narrow screens in all seven languages.

Run `node smoke-library.cjs` to verify categories, read-only version previews, copy restoration, image cleanup and concurrent edits in both editors. The suite simulates localStorage quota errors and late IndexedDB transaction aborts.

Use Node 22 and run `node test-portable.cjs` for note export and reimport limits. Run `node test-note-archive.cjs` for ZIP metadata, deflate and CRC checks. With the local server and offline editor built, run `node smoke-bundle.cjs` for batch selection, cancellation and preservation of Markdown and images. Run `node smoke-storage.cjs` alongside the browser tests to exercise large notes, image bundles, backup verification and quota rollback. The directory test uses a temporary browser file system with an injected picker. Manually check the system picker and permissions on each target platform before release.

### Verify upgrades

Run `python packaging-app/check-upgrade.py OLD_SERVER NEW_SERVER` on macOS with the two packaged DocuMindServer paths, Chrome, httpx, playwright-core and the project's Node dependencies available. The test launches each server on the same temporary localhost port and uses isolated browser profiles. It verifies draft text, pasted image bytes, language, workspace, restart, export and backup restoration.

The same check opens clean Chrome profiles at desktop and narrow widths. It verifies English quick mode, local OCR, Markdown and image downloads, and the edited draft after reload.

On a Windows test branch, changes to these checks trigger the Windows upgrade workflow. The test installs both verified installers to the same temporary directory on a disposable GitHub runner. Before testing another pair, update the release tag, artifact run ID and both installer hashes in the workflow. A test artifact must still be available. The workflow has no release step.

### Verify stability and progress recovery

After building the frontend, run `python packaging-app/check-stability.py desktop.py --cycles 100` from the project root. You can substitute a packaged server executable for `desktop.py`. The script starts an isolated service and exercises PDF size, page and batch limits, active and queued cancellation, progress reconnection, ZIP integrity and repeated conversions. On macOS and Linux it samples the main server's resident memory after cleanup. The readings exclude conversion workers and do not capture peak usage.

Run `node smoke-reconnect.cjs` with Playwright, Chrome and a running test server. The browser test interrupts progress notifications, retries after a temporary failure, simulates a deleted job and verifies that each scenario uploads the file only once.

For the RC acceptance run, add `--mixed-batches 5` to the stability command. Each round converts the same set of ten JPEGs, ten scanned PDFs, and two each of Word, Excel, PowerPoint and two-page table PDFs. The service stays running between the text and mixed phases. Use the project's Python dependencies and install psutil on Windows for resident memory readings.

The Windows upgrade workflow passes `--stability` to the upgrade check. It uses the exact upgraded executable for 100 cycles and five mixed rounds. On the disposable Windows runner it starts the application without `--test` and checks the home page and engine on a temporary loopback port. This verifies the local service. Interactive installation prompts and the default browser window still require desktop testing.

## Development build checks

Run `node test-proofread.cjs` and `node test-update.cjs` without a server. With Playwright Core, Chrome and the desktop test service, run `node smoke-ranges.cjs` for selected pages and local PDF recovery. Build both web and offline bundles before running `node smoke-shelf.cjs` and `node smoke-editor.cjs` for library search, visual editing and export.

Use **Desktop installers → Run workflow** on main for both platforms. A main commit containing `[build-desktop]` also runs the two installer jobs. The publish job requires a pushed version tag. See [signing instructions](packaging-app/SIGNING.md).

Run `node smoke-preserve.cjs` for mixed clipboard content, undo, selection and ZIP preservation. With Chrome and Playwright Core available, `python test-restart-service.py` launches temporary local services to verify explicit pause, interruption, recovery and cleanup. Supply a packaged server executable as the first argument to repeat the test on that build. Ordinary tests use fake credentials. The native credential check runs only on disposable GitHub-hosted Mac and Windows runners using random, nonfunctional values.

Run `python check_scan_tables.py` for synthetic screenshots, compressed images and scanned PDFs. With a running test server, use `python check_scan_tables.py --port 8766` and `node smoke-scan-tables.cjs` with `DOCUMIND_PORT` set to the same port. Set `DOCUMIND_PYTHON` to the project interpreter. Installed package checks enforce layout and preservation on each platform and report OCR differences separately. The default standalone command also requires exact text matches.

### Review and export regression checks

Run `python check_identifiers.py --json > identifiers.json` with RapidOCR 1.4.4 to record 180 synthetic cases. Compare another build with `python check_identifiers.py --baseline identifiers.json`. Inspect false warnings separately from wrong suggestions. Add `--stress` to both commands for the separate 288-image set. It includes intentional mixed IDs and controls rendered with and without blur and JPEG compression. A warning counts toward recall only if the highlighted span covers the error and its crop contains the source. These synthetic examples inform development and do not estimate real document accuracy.

Run `node smoke-proofread.cjs` against a local test service for localized edits, space previews, progress and undo. After building the offline editor, run `node smoke-picture-move.cjs` to verify image moves on the web and offline, including keyboard focus, original image bytes, protected blocks and restored drafts.

Run `node smoke-print.cjs` with Chrome and the project interpreter set in `DOCUMIND_PYTHON`. This captures the export page at print time and uses Chromium to generate A4 and Letter PDFs. It checks 48-column records, grouped printing of numeric tables and ambiguous row label fallback, repeating headers, row order, clipping, chart labels and flow steps. Set `DM_PRINT_OUT` to an existing directory to keep the PDFs for visual review. This test and the table download checks run on both installer jobs.

With a disposable local server, Chrome, Playwright Core and the project interpreter set in `DOCUMIND_PYTHON`, run `node smoke-review-save.cjs` to check two-window editing, History and the final archive. Run `node smoke-draft-save.cjs --offline` after building the offline editor. Run `node smoke-export-tables.cjs` to inspect real downloads without a server.
