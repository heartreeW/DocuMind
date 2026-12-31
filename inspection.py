"""Lightweight, offline source inventory. Runs in an isolated conversion process."""

import hashlib
import json
import re
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path
from unicodedata import normalize

# Require independent signals. A sentence mentioning a paper, an agreement
# or an illustration should not change the treatment of a whole file.
_ABSTRACT = re.compile(
    r"(?im)^[ \t]*(?:abstract\b|résumé\b|riassunto\b|zusammenfassung\b|摘\s*要|要旨|抄録)"
)
_RESEARCH = re.compile(
    r"(?im)^[ \t]*(?:key[ \t]*words?\b|mots[- ]clés\b|parole chiave\b|schlüsselwörter\b|"
    r"(?:\d{1,2}\.?[ \t]+)?(?:references|bibliogra(?:phy|phie|fia)|literaturverzeichnis|"
    r"参考文献|參考文獻)(?=[ \t]*(?:$|:|\[\d))|关[键鍵][词字]|關鍵[詞字]|"
    r"キーワード|doi[ \t]*:[ \t]*10\.)"
)
_AGREEMENT = re.compile(
    r"(?im)^[^\n]{0,65}(?:\b(?:agreement|contract|contrat|contratto)\b|vertrag\b|"
    r"协议[书]?|協議[書]?|合同|契約書|契約)"
)
_PARTIES = re.compile(
    r"(?i)\b(?:parties|party [ab]|entre les|tra le parti)\b|甲方|乙方|甲と乙|甲及び乙"
)
_BETWEEN = re.compile(r"(?i)\b(?:between|zwischen)\b")
_CLAUSES = re.compile(
    r"(?i)\b(?:effective date|signature[s]?|termination|governing law|résiliation|"
    r"firma|recesso|unterschrift|kündigung)\b|第[一二三四五六七八九十\d]+[条條]|"
    r"签[字名章]|簽[字名章]|違約|违约|署名"
)


@dataclass
class _Signals:
    """Keep evidence across selected pages, never a copy of the document."""

    abstract: bool = False
    research: bool = False
    agreement: bool = False
    parties: bool = False
    clauses: bool = False

    def add(self, text):
        if not text or (self.abstract and self.research):
            return
        # Limit work on pathological pages, leaving room for closing signatures.
        if len(text) > 48000:
            text = text[:24000] + "…\n…" + text[-24000:]
        text = normalize("NFKC", text)
        self.abstract = self.abstract or bool(_ABSTRACT.search(text))
        self.research = self.research or bool(_RESEARCH.search(text))
        self.agreement = self.agreement or bool(_AGREEMENT.search(text))
        self.parties = self.parties or bool(_PARTIES.search(text))
        # "Between" also occurs in ordinary prose about a contract. Require
        # independent evidence instead of counting one sentence three times.
        if not self.parties and _BETWEEN.search(text):
            self.parties = any(
                _BETWEEN.search(line)
                and not (_AGREEMENT.search(line) and _CLAUSES.search(line))
                for line in text.splitlines()
            )
        self.clauses = self.clauses or bool(_CLAUSES.search(text))


def _diagram(text):
    lines = [s.strip() for s in text.splitlines() if s.strip()]
    if not 4 <= len(lines) <= 90 or len(text) > 3000:
        return False
    if sum(len(line) <= 48 for line in lines) < 0.7 * len(lines):
        return False
    steps = re.findall(r"(?im)^\s*(?:step\s*0?|0)([1-9])(?=\s|[.、:)])", text)
    return steps[:3] == ["1", "2", "3"] or len(re.findall(r"→|⇒|->|➜|➡", text)) >= 2


@dataclass
class _Header:
    cache: dict
    fingerprint: tuple
    labels: set

    def repeated(self):
        return self.cache.get(self.fingerprint) in self.labels

    def record(self, text):
        """Suppress only an exact, complete duplicate of visible native text."""
        if text.strip() not in self.labels:
            return False
        self.cache[self.fingerprint] = text.strip()
        return True


class HeaderOCR:
    """Per-conversion reuse for tiny printed mastheads. Always keep the image."""

    def __init__(self, inventory):
        self.enabled = bool(
            inventory
            and inventory.get("pages")
            and inventory.get("documentType") in ("docPaper", "docContract")
            and not any(inventory.get(k) for k in ("scans", "ocrLayers", "pdfMixed"))
        )
        self.cache = {}

    def candidate(self, page, block, native_text):
        if not self.enabled or page.rotation or len(native_text.strip()) < 120:
            return None
        import pymupdf as pdf

        bounds = page.rect
        header = pdf.Rect(0, 0, bounds.width, bounds.height * 0.09)
        rect = pdf.Rect(block["bbox"])
        width, height = block["width"], block["height"]
        # Keep square icons/QR codes, screenshots, rotated and masked images
        # on the normal OCR path, even if they happen to repeat.
        if (
            rect.is_empty
            or rect not in header
            or rect.width > min(130, bounds.width * 0.24)
            or rect.height > min(22, bounds.height * 0.03)
            or rect.width < 3.5 * rect.height
            or width > 384
            or height > 80
            or width < 3.5 * height
            or block.get("mask")
            or any(block["transform"][1:3])
        ):
            return None
        try:
            blocks = page.get_text(
                "dict",
                clip=header,
                flags=pdf.TEXTFLAGS_DICT & ~pdf.TEXT_PRESERVE_IMAGES,
            )["blocks"]
        except Exception:  # noqa: BLE001 - uncertain layout must never skip OCR
            return None
        labels = set()
        visible = {line.strip() for line in native_text.splitlines()}
        for row in blocks:
            for line in row.get("lines", []):
                spans = line["spans"]
                if not all(span.get("alpha") == 255 for span in spans):
                    continue
                label = "".join(span["text"] for span in spans).strip()
                if (
                    label in visible
                    and len(label) <= 80
                    and sum(ch.isalpha() for ch in label) >= 4
                    and all(ch.isalpha() or ch in " -&." for ch in label)
                ):
                    labels.add(label)
        if not labels:
            return None
        fingerprint = (tuple(rect), hashlib.sha256(block["image"]).digest())
        return _Header(self.cache, fingerprint, labels)


def classification(inventory, text="", *, signals=None):
    """Return only translation keys and an offline mode, never source excerpts.

    For an image we can refine the initial inventory after the existing local
    OCR pass. No additional OCR or network requests run during inspection.
    """

    def result(kind, evidence, *, native=False):
        return {
            "documentType": kind,
            "evidence": evidence,
            "recommendation": kind + "Hint",
            "suggestedMode": "faithful"
            if native and not inventory.get("ocr")
            else "auto",
        }

    if "sheets" in inventory:
        return result("docTable", "docSheetEvidence", native=True)
    if "slides" in inventory:
        return result("docSlides", "docSlideEvidence", native=True)
    pages = inventory.get("pages", 0)
    scans = inventory.get("scans", 0) + inventory.get("ocrLayers", 0)
    # Preserve the no-text count and existing OCR policy. A truly empty
    # separator is not evidence of a scanned page among native pages.
    if pages and scans == pages:
        return result("docScan", "docScanEvidence")
    if (
        scans > inventory.get("blankPages", 0)
        or inventory.get("pdfMixed")
        or inventory.get("mixedOverlays")
    ):
        return result("docMixed", "docMixedEvidence")
    if signals is None:
        signals = _Signals()
        signals.add(text)
    if signals.abstract and signals.research:
        return result("docPaper", "docPaperEvidence", native=True)
    if signals.agreement and signals.parties and signals.clauses:
        return result("docContract", "docContractEvidence", native=True)
    previous = inventory.get("documentType")
    if previous not in (None, "docText", "docImage"):
        return result(previous, inventory["evidence"], native=True)
    if inventory.get("tables"):
        return result("docTable", "docTableEvidence", native=True)
    image = "pixels" in inventory
    if (image or (pages == 1 and inventory.get("visualPages"))) and _diagram(
        normalize("NFKC", text[:3001])
    ):
        return result("docInfographic", "docGraphicEvidence")
    if image:
        return result("docImage", "docImageEvidence")
    return result("docText", "docTextEvidence", native=True)


def inspect_file(path, *, count_tables=True, pages=None):
    ext = path.suffix.lower()
    data = {"images": 0, "scans": 0, "visualPages": 0}
    sample = ""
    signals = _Signals()
    if ext == ".pdf":
        import pymupdf as pdf

        from pdf_layout import Tail, page_grids, scan_body

        previous = None
        with pdf.open(path) as doc:
            if doc.needs_pass or len(doc) > 300:
                raise ValueError()
            selected = list(range(1, len(doc) + 1)) if pages is None else list(pages)
            if (
                not selected
                or any(type(n) is not int or not 1 <= n <= len(doc) for n in selected)
                or len(set(selected)) != len(selected)
            ):
                raise ValueError()
            data.update(
                pages=len(selected),
                characters=0,
                vectors=0,
                tables=0,
                pdfMixed=0,
                possibleJoins=0,
            )
            for number in selected:
                page = doc[number - 1]
                text = page.get_text().strip()
                signals.add(text)
                if len(selected) == 1:
                    sample = text[:3001]
                drawings = len(page.get_drawings())
                if count_tables and drawings < 1500 and text:
                    try:
                        blocks = page.get_text(
                            "dict",
                            sort=True,
                            flags=pdf.TEXTFLAGS_DICT & ~pdf.TEXT_PRESERVE_IMAGES,
                        )["blocks"]
                        for grid in page_grids(page, blocks, ruled=bool(drawings)):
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
                if not (text or images or drawings or page.get_bboxlog()):
                    data["blankPages"] = data.get("blankPages", 0) + 1
                kinds = set()
                if (
                    text
                    and images == 1
                    and not drawings
                    and not page.rotation
                    and (pdf.Rect(image_info[0]["bbox"]) & page.rect).get_area()
                    >= 0.95 * page.rect.get_area()
                ):
                    kinds = {kind for kind, _ in page.get_bboxlog()}
                if kinds == {"ignore-text", "fill-image"}:
                    data["ocrLayers"] = data.get("ocrLayers", 0) + 1
                elif text and images and scan_body(page, image_info) is not None:
                    data["pdfMixed"] += 1
                elif "ignore-text" in kinds and kinds.intersection(
                    {"fill-text", "stroke-text"}
                ):
                    # Visible annotations over a scan's invisible search layer.
                    # Classification only, not permission to discard either layer.
                    data["mixedOverlays"] = data.get("mixedOverlays", 0) + 1
                data["images"] += images
                data["characters"] += len(text)
                data["vectors"] += drawings
                data["scans"] += int(not text)
                data["visualPages"] += int(bool(images or drawings or not text))
    elif ext in (".docx", ".xlsx", ".pptx"):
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
                from defusedxml.ElementTree import iterparse

                data.update(tables=0, paragraphs=0)
                runs = []
                length = 0
                with z.open("word/document.xml") as body:
                    for _, node in iterparse(body):
                        if node.tag.endswith("}tbl"):
                            data["tables"] += 1
                        elif node.tag.endswith("}p"):
                            data["paragraphs"] += 1
                            signals.add("".join(runs))
                            runs.clear()
                            length = 0
                        elif node.tag.endswith("}t") and node.text and length < 48000:
                            run = node.text[: 48000 - length]
                            runs.append(run)
                            length += len(run)
                        node.clear()
    else:
        from PIL import Image

        with Image.open(path) as im:
            data.update(images=1, pixels=f"{im.width} × {im.height}")
    data["ocr"] = bool(data["scans"] or data["images"])
    data["canAnalyze"] = bool(data["visualPages"] or data["images"])
    data.update(classification(data, sample, signals=signals))
    return data


if __name__ == "__main__":
    Path(sys.argv[2]).write_text(json.dumps(inspect_file(Path(sys.argv[1]))))
