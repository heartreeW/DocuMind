# Desktop signing

The public workflow runs with `DOCUMIND_SIGNING=local`. It creates an ad hoc macOS app, an unsigned DMG and unsigned Windows executables. Neither the release page nor the upgrade check implies notarization.

For an isolated release build, use the existing packaging commands in [installation.md](../docs/installation.md) on a provisioned signing machine. Keep private keys outside the repository. Set `DOCUMIND_SIGNING=release` throughout packaging. Missing configuration, signer errors and verification failures stop the build. Discard the staging directory after any failure.

## macOS

Set `DOCUMIND_MAC_IDENTITY` to the full Developer ID Application identity including its parenthesized team ID. Set `DOCUMIND_MAC_KEYCHAIN` to the absolute path of a dedicated, unlocked build keychain with the signing identity. No import or unlock runs in the scripts.

`bundle.sh` signs the nested runtime and app with hardened runtime and a timestamp. `packaging-app/dmg.sh` verifies the staged app and signs the DMG. Verification checks the Apple certificate chain, Developer ID Application extension and team ID. Apple notarization and stapling remain separate release steps. See [Apple’s code signing requirements](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements).

## Windows

Make the Windows SDK's `signtool.exe` available on PATH. Set `DOCUMIND_WINDOWS_THUMBPRINT` to a 40-character hexadecimal certificate thumbprint in the current user's certificate store and `DOCUMIND_TIMESTAMP_URL` to the signing provider's HTTPS RFC 3161 endpoint. The private key must be accessible to SignTool on this host.

`packaging-app/windows.ps1` signs and verifies the app before packaging and the installer before installing. It uses SHA-256 for file and timestamp digests. See [Microsoft’s SignTool options](https://learn.microsoft.com/en-us/dotnet/framework/tools/signtool-exe).

## Verification

`python -m unittest test_signing` checks command construction and failure handling with offline stubs. No real certificate is used. Run the installed-app checks on both systems and regenerate release checksums after any signing or stapling operation.
