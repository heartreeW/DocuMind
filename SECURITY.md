# Security and privacy

DocuMind is for trusted files on a single Windows or macOS computer. Keep the server on loopback. Do not expose it through a public tunnel or shared proxy. There is no user authentication or isolation between users of the same local service.

- Apple Vision and RapidOCR process images locally. External OCR sends a test image, then relevant images and rendered pages to the selected endpoint. A local model server may have its own network or logging settings.
- Enter secrets only in the key field. DocuMind uses them for the current request or conversion. They are not deliberately stored in browser storage, reports or logs. Language and saved model profiles (including endpoint and account ID) persist in the browser. Preview copies remain in temporary storage until job cleanup. Memory copies cannot be guaranteed to disappear immediately.
- Jobs use temporary disk storage. Delete individual jobs in History. Normal shutdown removes the session. Crashes can leave temporary files. Downloaded copies remain wherever you saved them.
- Editing Markdown leaves the original images, OCR readings, formula records and model comparisons in the ZIP. Review those files separately before sharing any edited or redacted document.
- Only open trusted documents. File type checks and processing limits reduce exposure but do not sandbox every parser. Review generated Markdown before opening it in tools that load remote resources or run plugins.

## Reporting a concern

Use a private channel agreed with the maintainer. A dedicated public reporting address has not been designated. Include version, macOS version, impact and minimal reproduction steps using synthetic data. Omit credentials, private documents and identifiable screenshots. Revoke any exposed credentials through the issuing service.
