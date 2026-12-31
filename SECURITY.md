# Security and privacy

DocuMind is for trusted files on a single Windows or macOS computer. Keep the server on loopback. Do not expose it through a public tunnel or shared proxy. There is no user authentication or isolation between users of the same local service.

- Apple Vision and RapidOCR process images locally. External OCR sends a test image, then relevant images and rendered pages to the selected endpoint. A local model server may have its own network or logging settings.
- Enter secrets only in the key field. Keys are temporary by default. In the development build, explicitly saving a key persists it in macOS Keychain or Windows Credential Manager for that provider, endpoint and account. Deleting a browser profile, draft or job does not remove the key. Select the same endpoint and use **Use saved key** and **Delete saved key** to remove it. Other clients with access to the local service may use or delete a saved credential. Use this feature only on a trusted, single-user machine. They are not deliberately stored in browser storage, reports or logs. Language and saved model profiles (including endpoint and account ID) persist in the browser. Preview copies remain in temporary storage until job cleanup. Memory copies cannot be guaranteed to disappear immediately.
- Note drafts store text in localStorage and pasted pictures in IndexedDB by default. An OCR request inside a note sends only the selected image to the loopback service. The transcription stays outside the saved note until inserted. Anyone using the same browser profile and address can read them. Turn off autosave before pasting sensitive notes. Disabling it leaves older drafts intact. Delete drafts in the recovery list. Job deletion and service shutdown do not remove note drafts.
- Manual versions can retain old text and images after you remove them from the current note. Version names and excerpts are stored with the draft in localStorage. Version text and linked image copies use IndexedDB. Delete individual versions or delete their parent draft to remove them. The draft backup includes category names and excludes version history.

- Backups contain unencrypted Markdown and original linked images. Keep them private. File digests help detect accidental changes and do not authenticate the sender. Folder access is requested interactively. Each save creates a new subfolder and the application does not retain the directory handle. Deleting drafts does not erase exported copies.
- Jobs use temporary disk storage. Paused or retryable local PDFs retain the source and per-page OCR checkpoints in the job directory. Resuming may transfer them to a new job. These files are excluded from downloads. Delete individual jobs in History. Normal shutdown removes the session. Crashes can leave temporary files. Downloaded copies remain wherever you saved them.
- Editing Markdown leaves the original images, OCR readings, formula records and model comparisons in the ZIP. Review those files separately before sharing any edited or redacted document.
- Only open trusted documents. File type checks and processing limits reduce exposure but do not sandbox every parser. Review generated Markdown before opening it in tools that load remote resources or run plugins.

## Reporting a concern

Use a private channel agreed with the maintainer. A dedicated public reporting address has not been designated. Include version, macOS version, impact and minimal reproduction steps using synthetic data. Omit credentials, private documents and identifiable screenshots. Revoke any exposed credentials through the issuing service.

## Update checks in development builds

The Help panel can check this repository's latest stable release through the local service. Checks are manual by default. If enabled, the application checks on startup at most once per day per browser profile. GitHub receives a request from the device without documents or provider keys. Users select and install updates themselves.
