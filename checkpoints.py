"""Local PDF retries. Checkpoint records are private to one local document."""

import hashlib
import json
import tempfile
from pathlib import Path


def page_selection(pages, total=300):
    if pages is None or pages == []:
        return list(range(1, total + 1))
    if (
        not isinstance(pages, list)
        or len(pages) > 300
        or any(type(n) is not int or not 1 <= n <= total for n in pages)
    ):
        raise ValueError("pageRangeError")
    return sorted(set(pages))


def checkpointed_ocr(folder, image, layout, recognize):
    """Reuse only successful local reads of identical pixels on the same page.

    No failure or empty response is cached. Cache writes are optional, atomic
    and bounded. A damaged checkpoint must never replace the source text.
    """

    def read():
        return recognize({"provider": "local"}, image, layout=layout)

    if folder is None:
        return read(), False
    if folder.is_symlink() or folder.is_junction():
        return read(), False
    digest = hashlib.sha256(image.read_bytes()).hexdigest()
    target = folder / (digest + ".json")
    try:
        if (
            target.is_symlink()
            or target.stat().st_size > 128 * 1024 + 128
            or not target.is_file()
        ):
            return read(), False
        entry = json.loads(target.read_bytes())
        if not isinstance(entry, dict):
            raise TypeError()
        checksum = entry.pop("checksum", None)
        data = json.dumps(entry, ensure_ascii=False).encode()
        if hashlib.sha256(digest.encode() + data).hexdigest() != checksum:
            raise ValueError()
        text, boxes = entry["text"], entry["boxes"]
        if (
            isinstance(text, str)
            and text.strip()
            and isinstance(boxes, list)
            and all(
                isinstance(b, dict)
                and isinstance(b.get("text"), str)
                and all(isinstance(b.get(k), (float, int)) for k in ("x", "y"))
                for b in boxes
            )
        ):
            layout.extend(boxes)
            return text, True
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        pass
    text = read()
    if text and text.strip():
        try:
            entry = {"text": text, "boxes": layout}
            data = json.dumps(entry, ensure_ascii=False).encode()
            if len(data) <= 128 * 1024:
                folder.mkdir(exist_ok=True)
                entry["checksum"] = hashlib.sha256(digest.encode() + data).hexdigest()
                with tempfile.TemporaryDirectory(dir=folder) as staging:
                    tmp = Path(staging) / "part"
                    tmp.write_bytes(json.dumps(entry, ensure_ascii=False).encode())
                    tmp.replace(target)
        except (OSError, TypeError, ValueError):
            pass
    return text, False
