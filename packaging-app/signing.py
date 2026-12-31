"""Optional desktop signing on a provisioned build host. No certificate imports."""

import os
import re
import subprocess
import sys
from pathlib import Path

TARGETS = {
    "mac-app": Path("release/DocuMind.app"),
    "mac-dmg": Path("release/DocuMind-macOS-arm64.dmg"),
    "win-app": Path("build/runtime/DocuMind/DocuMind.exe"),
    "win-setup": Path("release/DocuMind-Windows-x64-Setup.exe"),
}


def run(*args):
    subprocess.run(args, check=True)


def nested_code(app):
    # The frozen Python runtime is packaged as a resource. Sign nested
    # Mach-O files before their containing frameworks and the outer app.
    for path in sorted(
        (app / "Contents/Resources").rglob("*"), key=lambda p: -len(p.parts)
    ):
        if path.is_symlink():
            continue
        if path.is_dir() and path.suffix == ".framework":
            yield path
        elif path.is_file():
            with path.open("rb") as f:
                if f.read(4).hex() in {"cffaedfe", "feedfacf", "cafebabe", "cafebabf"}:
                    yield path


def sign_mac(path, env):
    identity = env.get("DOCUMIND_MAC_IDENTITY", "")
    keychain = Path(env.get("DOCUMIND_MAC_KEYCHAIN", ""))
    match = re.fullmatch(r"Developer ID Application: .+ \(([A-Z0-9]{10})\)", identity)
    if not match or not keychain.is_absolute() or keychain.name.startswith("login."):
        raise ValueError(
            "Specify a Developer ID Application and dedicated build keychain"
        )
    requirement = (
        "=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists "
        "and certificate leaf[field.1.2.840.113635.100.6.1.13] exists "
        f'and certificate leaf[subject.OU] = "{match[1]}"'
    )
    args = [
        "codesign",
        "--force",
        "--sign",
        identity,
        "--keychain",
        keychain,
        "--timestamp",
    ]
    if path.suffix == ".app":
        args.extend(["--options", "runtime"])
        for child in nested_code(path):
            run(*args, child)
            run("codesign", "--verify", "--strict", "-R", requirement, child)
    else:
        # Avoid wrapping a stale ad hoc build in a signed disk image.
        run(
            "codesign",
            "--verify",
            "--deep",
            "--strict",
            "-R",
            requirement,
            Path("build/disk/DocuMind.app"),
        )
    run(*args, path)
    run("codesign", "--verify", "--deep", "--strict", "-R", requirement, path)
    print("Developer ID signature verified. Notarization is separate.")


def sign_windows(path, env):
    thumbprint = env.get("DOCUMIND_WINDOWS_THUMBPRINT", "")
    timestamp = env.get("DOCUMIND_TIMESTAMP_URL", "")
    if not re.fullmatch(r"[a-fA-F0-9]{40}", thumbprint) or not re.fullmatch(
        r"https://[a-zA-Z0-9.-]+(?:/[a-zA-Z0-9._/-]*)?", timestamp
    ):
        raise ValueError("Specify a certificate thumbprint and HTTPS timestamp URL")
    # /sha1 selects a certificate in the store. Both digests use SHA-256.
    run(
        "signtool.exe",
        "sign",
        "/sha1",
        thumbprint,
        "/fd",
        "SHA256",
        "/tr",
        timestamp,
        "/td",
        "SHA256",
        path,
    )
    run("signtool.exe", "verify", "/pa", "/all", "/tw", path)
    print("Authenticode signature verified.")


def sign(target, env):
    path = TARGETS[target]
    mode = env.get("DOCUMIND_SIGNING", "local")
    if mode == "local":
        if target == "mac-app":
            run("codesign", "--force", "--deep", "--sign", "-", path)
            run("codesign", "--verify", "--deep", "--strict", path)
            print("Ad hoc app signature only. No Developer ID or notarization.")
        else:
            print(f"{path} is unsigned.")
    elif mode != "release":
        raise ValueError("DOCUMIND_SIGNING must be local or release")
    elif target.startswith("mac-"):
        sign_mac(path, env)
    else:
        sign_windows(path, env)


if __name__ == "__main__":
    sign(sys.argv[1], os.environ)
