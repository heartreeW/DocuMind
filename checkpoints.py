"""Local PDF retries. All files live under the job's private staging directory."""

import hashlib
import json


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
    digest = hashlib.sha256(image.read_bytes()).hexdigest()
    target = folder / (digest + ".json")
    try:
        entry = json.loads(target.read_bytes())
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
    except (OSError, ValueError, TypeError, KeyError):
        pass
    text = read()
    if text and text.strip():
        try:
            data = json.dumps(
                {"text": text, "boxes": layout}, ensure_ascii=False
            ).encode()
            if len(data) <= 128 * 1024:
                folder.mkdir(exist_ok=True)
                tmp = target.with_suffix(".tmp")
                tmp.write_bytes(data)
                tmp.replace(target)
        except (OSError, TypeError, ValueError):
            pass
    return text, False
