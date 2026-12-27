"""Lightweight, offline source inventory. Runs in an isolated conversion process."""

import json
import sys
import zipfile
from pathlib import Path


def inspect_file(path, *, count_tables=True):
    ext = path.suffix.lower()
    data = {"images": 0, "scans": 0, "visualPages": 0}
    if ext == ".pdf":
        import pymupdf as pdf

        from pdf_layout import Tail, page_grids, scan_body

        previous = None
        with pdf.open(path) as doc:
            if doc.needs_pass or len(doc) > 300:
                raise ValueError()
            data.update(
                pages=len(doc),
                characters=0,
                vectors=0,
                tables=0,
                pdfMixed=0,
                possibleJoins=0,
            )
            for page in doc:
                text = page.get_text().strip()
                drawings = len(page.get_drawings())
                if count_tables and 0 < drawings < 1500 and text:
                    try:
                        blocks = page.get_text(
                            "dict",
                            sort=True,
                            flags=pdf.TEXTFLAGS_DICT & ~pdf.TEXT_PRESERVE_IMAGES,
                        )["blocks"]
                        for grid in page_grids(page, blocks):
                            n = page.number + 1
                            extra = previous.continuation(grid, n) if previous else None
                            if extra:
                                data["possibleJoins"] += 1
                                if (
                                    previous.start == previous.page
                                    and len(previous.grid.rows) == 1
                                ):
                                    data["tables"] += 1
                                previous = Tail(
                                    n, 0, grid, previous.header, previous.start
                                )
                            else:
                                data["tables"] += int(len(grid.rows) > 1)
                                previous = Tail(n, 0, grid, grid.header, n)
                    except Exception:  # noqa: BLE001 - keep the rest of the inventory on parser failure
                        data["partialTables"] = True
                image_info = page.get_image_info()
                images = len(image_info)
                if count_tables and text and scan_body(page, image_info) is not None:
                    data["pdfMixed"] += 1
                data["images"] += images
                data["characters"] += len(text)
                data["vectors"] += drawings
                data["scans"] += int(not text)
                data["visualPages"] += int(bool(images or drawings or not text))
    elif ext in (".docx", ".xlsx", ".pptx"):
        import re

        with zipfile.ZipFile(path) as z:
            names = z.namelist()
            data["images"] = sum("/media/" in n and not n.endswith("/") for n in names)
            if ext == ".xlsx":
                sheets = [
                    n for n in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)
                ]
                data["sheets"] = len(sheets)
                data["formulas"] = sum(
                    len(re.findall(rb"<(?:\w+:)?f[ >\/]", z.read(n))) for n in sheets
                )
            elif ext == ".pptx":
                data["slides"] = sum(
                    bool(re.fullmatch(r"ppt/slides/slide\d+\.xml", n)) for n in names
                )
            else:
                body = z.read("word/document.xml")
                data["tables"] = body.count(b"<w:tbl>")
                data["paragraphs"] = len(re.findall(rb"<w:p[ >]", body))
    else:
        from PIL import Image

        with Image.open(path) as im:
            data.update(images=1, pixels=f"{im.width} × {im.height}")
    data["ocr"] = bool(data["scans"] or data["images"])
    data["canAnalyze"] = bool(data["visualPages"] or data["images"])
    return data


if __name__ == "__main__":
    Path(sys.argv[2]).write_text(json.dumps(inspect_file(Path(sys.argv[1]))))
