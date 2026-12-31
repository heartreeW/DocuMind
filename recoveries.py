"""Optional single-PDF recovery across service restarts.

The server owns the lease. Workers see only the cache path. Neither path nor
credentials are accepted from conversion settings or returned with snapshots.
"""

import hashlib
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path

from checkpoints import page_selection

LIFETIME = 7 * 86400
MAX_RECORDS = 15
MAX_SOURCE = 30 * 1024**2
FLAGS = (
    "includeImages",
    "structure",
    "joinTables",
    "ocrLabel",
    "includeAnalysis",
    "qualityNotes",
    "native",
    "extract",
    "ocr",
)
MODES = ("auto", "offline", "faithful", "custom")


def directory():
    if base := os.environ.get("DOCUMIND_RECOVERY_HOME"):
        return Path(base)
    if sys.platform == "win32":
        root = Path(os.environ["LOCALAPPDATA"])
    elif sys.platform == "darwin":
        root = Path.home() / "Library" / "Application Support"
    else:
        root = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state"))
    return root / "DocuMind" / "Recovery-v1"


def options(cfg):
    """Only allow local conversion choices, even when reading from disk."""
    if not isinstance(cfg, dict):
        raise TypeError()
    mode = cfg.get("mode", "custom")
    if mode not in MODES or (mode == "custom" and cfg.get("provider") != "local"):
        raise ValueError()
    settings = {k: cfg[k] for k in FLAGS if type(cfg.get(k)) is bool}
    lang = cfg.get("lang", 1)
    label = cfg.get("labelLanguage", "auto")
    if (
        type(lang) is not int
        or lang not in range(7)
        or label
        not in ("auto", "interface", "en", "zh-CN", "zh-TW", "ja", "it", "de", "fr")
    ):
        raise ValueError()
    settings.update(
        provider="local", mode=mode, lang=lang, labelLanguage=label, vision=False
    )
    ranges = cfg.get("pageRanges")
    if ranges is not None:
        if not isinstance(ranges, list) or len(ranges) != 1:
            raise ValueError()
        if ranges[0] is not None:
            settings["pageRanges"] = [page_selection(ranges[0])]
    return settings


def _safe(p):
    return not (p.is_symlink() or p.is_junction())


def _folder(j):
    home = directory()
    if not re.fullmatch(r"[a-f0-9]{32}", j) or not _safe(home) or not _safe(home / j):
        raise ValueError()
    return home / j


def _lock(path):
    # An OS lease disappears even after a crash. A second local service must
    # never collect, delete or restart a PDF still owned by the first.
    marker = path / "lease"
    if not _safe(marker):
        raise ValueError()
    stream = marker.open("a+b")
    try:
        if sys.platform == "win32":
            import msvcrt

            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        stream.close()
        raise
    return stream


def _checksum(path):
    if (
        not _safe(path)
        or not path.is_file()
        or not 0 < path.stat().st_size <= MAX_SOURCE
    ):
        raise ValueError()
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


class SavedPDF:
    def __init__(self, j):
        self.path = _folder(j)
        self.lease = _lock(self.path)
        self.source = self.path / "source.pdf"
        self.metadata = self.path / "job.json"
        self.cache = self.path / "pages"

    def close(self):
        self.lease.close()

    def remove(self):
        # Leave the lease in place until all potentially sensitive files are gone.
        try:
            self.source.unlink(missing_ok=True)
            self.metadata.unlink(missing_ok=True)
            if self.cache.exists():
                shutil.rmtree(self.cache)
        finally:
            self.close()
        shutil.rmtree(self.path, ignore_errors=True)

    def expired(self):
        stamp = self.metadata if self.metadata.is_file() else self.path
        return time.time() - stamp.stat().st_mtime >= LIFETIME

    def read(self):
        if (
            not _safe(self.metadata)
            or self.metadata.stat().st_size > 16384
            or not _safe(self.cache)
            or not self.cache.is_dir()
        ):
            raise ValueError()
        data = json.loads(self.metadata.read_bytes())
        if not isinstance(data, dict) or data.get("version") != 1:
            raise ValueError()
        name = data.get("name")
        if (
            not isinstance(name, str)
            or not name.lower().endswith(".pdf")
            or len(name) > 1024
        ):
            raise ValueError()
        return name, options(data.get("settings")), data.get("sha256")

    def restore(self, dst):
        if self.expired():
            self.remove()
            raise ValueError()
        name, settings, digest = self.read()
        dst.mkdir(parents=True, exist_ok=False)
        if _checksum(self.source) != digest:
            raise ValueError()
        shutil.copyfile(self.source, dst / "source.pdf")
        if _checksum(dst / "source.pdf") != digest:
            raise ValueError()
        self.metadata.touch()
        return name, settings

    def pages(self):
        return sum(
            1
            for p in self.cache.iterdir()
            if p.name.isdigit() and _safe(p) and p.is_dir() and any(p.glob("*.json"))
        )


def create(j, source, name, cfg):
    settings = options(cfg)
    if len(name) > 1024 or not name.lower().endswith(".pdf"):
        raise ValueError()
    folder = _folder(j)
    folder.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    list_saved()
    if (
        sum(
            bool(re.fullmatch(r"[a-f0-9]{32}", p.name)) for p in folder.parent.iterdir()
        )
        >= MAX_RECORDS
    ):
        raise ValueError()
    folder.mkdir(mode=0o700)
    saved = SavedPDF(j)
    try:
        saved.cache.mkdir(mode=0o700)
        shutil.copyfile(source, saved.source)
        meta = {
            "version": 1,
            "name": name,
            "settings": settings,
            "sha256": _checksum(source),
        }
        if _checksum(saved.source) != meta["sha256"]:
            raise ValueError()
        temp = folder / "job.part"
        temp.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        temp.replace(saved.metadata)
        return saved
    except (ValueError, OSError):
        saved.remove()
        raise


def list_saved():
    """Hide live leases. Keep broken records visible so users can delete them."""
    home = directory()
    if not home.is_dir() or not _safe(home):
        return []
    records = []
    for path in home.iterdir():
        if not re.fullmatch(r"[a-f0-9]{32}", path.name) or not path.is_dir():
            continue
        try:
            saved = SavedPDF(path.name)
        except (ValueError, OSError):
            continue
        try:
            if saved.expired():
                saved.remove()
                continue
            try:
                name, _, _ = saved.read()
                pages = saved.pages()
                valid = True
            except (OSError, ValueError, TypeError, RecursionError):
                name, pages, valid = "PDF", 0, False
            records.append(
                {
                    "id": path.name,
                    "done": True,
                    "saved": True,
                    "recovered": True,
                    "canResume": valid,
                    "paused": True,
                    "items": [
                        {
                            "name": name,
                            "folder": "1",
                            "ok": False,
                            "status": "recoverReady" if valid else "recoverCorrupt",
                            "cachedPages": pages,
                        }
                    ],
                }
            )
        finally:
            saved.close()
    return records
