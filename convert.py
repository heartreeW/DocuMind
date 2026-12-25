import io
import json
import math
import re
import resource
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageOps

from provider import recognize

Image.MAX_IMAGE_PIXELS = 24000000


def number(v):
    if isinstance(v, bool):
        raise ValueError()
    x = float(v)
    if not math.isfinite(x):
        raise ValueError()
    return x


def excel(path, report, t):
    import openpyxl

    raw, cached = [
        openpyxl.load_workbook(path, data_only=d, keep_links=False)
        for d in (False, True)
    ]
    lines = []
    for s in raw:
        if s.max_column * s.max_row > 300000:
            raise ValueError()
        lines.append("## " + s.title + "\n")
        for i, row in enumerate(s.rows, 1):
            cells = []
            for c in row:
                v = c.value
                if c.data_type == "f":
                    v = cached[s.title][c.coordinate].value
                    rec = dict(
                        cell=s.title + "!" + c.coordinate,
                        formula=c.value,
                        cache=v,
                        status="needs_review",
                    )
                    # Save Rate = Saves / Views, or another explicit cell-to-cell division.
                    m = re.fullmatch(
                        r"=\s*([A-Z]+[1-9]\d*)\s*/\s*([A-Z]+[1-9]\d*)",
                        str(c.value).replace("$", ""),
                    )
                    if m:
                        try:
                            a, b = [number(s[k].value) for k in m.groups()]
                            x = number(a / b)
                            rec.update(inputs=[a, b], calculated=x)
                            if v is None:
                                v = x
                                rec.update(status="recovered")
                            elif math.isclose(x, number(v), abs_tol=1e-12):
                                rec.update(status="verified")
                        except (
                            ValueError,
                            TypeError,
                            ZeroDivisionError,
                            OverflowError,
                        ):
                            pass
                    if rec["status"] == "needs_review":
                        report["warnings"].append(rec["cell"] + " · " + t("公式待复核"))
                    report["formulas"].append(rec)
                    if v is None:
                        v = c.value
                if isinstance(v, (int, float)) and re.fullmatch(
                    r"0(\.0+)?%", c.number_format
                ):
                    digits = c.number_format.count("0") - 1
                    v = f"{v:.{digits}%}"
                cells.append(
                    "" if v is None else str(v).replace("|", r"\|").replace("\n", " ")
                )
            lines.append("| " + " | ".join(cells) + " |")
            if i == 1:
                lines.append("|" + "---|" * len(row))
        lines.append("")
    return "\n".join(lines)


def convert(path, out, cfg):
    resource.setrlimit(resource.RLIMIT_CPU, (100, 105))
    resource.setrlimit(resource.RLIMIT_FSIZE, (150000000, 150000000))
    words = json.loads(Path(__file__).with_name("languages.json").read_text())
    lang = cfg.get("lang", 1)

    def t(k):
        return words[k][lang]

    def page_label(i):
        if lang in (0, 6):
            return f"第 {i} {t('页码')}"
        if lang == 2:
            return f"{i} ページ"
        return f"{t('页码')} {i}"

    assets = out / "assets"
    assets.mkdir()
    report = dict(
        file=cfg["name"],
        provider=cfg["provider"],
        model=cfg.get("model"),
        warnings=[],
        formulas=[],
        images=[],
    )
    warnings = report["warnings"]
    lines = []

    def image(data, src):
        n = len(report["images"]) + 1
        if n > 100:
            raise ValueError()
        try:
            im = Image.open(io.BytesIO(data))
            if im.format not in ["JPEG", "WEBP", "PNG", "GIF", "TIFF", "BMP"]:
                raise ValueError()
            suffix = im.format.lower()
            im = ImageOps.exif_transpose(im).convert("RGB")
        except Exception:
            warnings.append(src + " · " + t("图片格式无法读取"))
            return
        rel = f"assets/{n}.{suffix}"
        (out / rel).write_bytes(data)
        lines.append(f"![{t('图片')} {n}]({rel})")
        item = dict(source=src, path=rel, status="skipped")
        report["images"].append(item)
        if cfg["ocr"]:
            print(f"{t('识别图片')} {n}", flush=True)
            try:
                im.thumbnail((3000, 3000))
                tmp = path.parent / "ocr.png"
                im.save(tmp)
                text = recognize(cfg, tmp)
                if not text:
                    raise ValueError()
                item.update(text=text, status="needs_review")
                lines.append("**" + t("图片识别 · 待复核") + "**\n\n" + text)
            except Exception:
                item.update(status="unreadable")
                warnings.append(src + " · " + t("未识别出文字，请查看原图"))
                lines.append("[unreadable]")

    ext = path.suffix
    if ext == ".pdf":
        import pymupdf as pdf

        with pdf.open(path) as doc:
            if doc.needs_pass or len(doc) > 300:
                raise ValueError()
            for i, page in enumerate(doc, 1):
                print(f"{page_label(i)} / {len(doc)}", flush=True)
                lines.append("## " + page_label(i))
                page_text = page.get_text(sort=True).strip()
                if page_text:
                    lines.append(page_text)
                    if cfg["extract"]:
                        for obj in page.get_images():
                            image(doc.extract_image(obj[0])["image"], page_label(i))
                else:
                    z = min(2, 2500 / max(page.rect.width, page.rect.height))
                    image(
                        page.get_pixmap(matrix=pdf.Matrix(z, z)).tobytes(),
                        page_label(i),
                    )
    elif ext in [".xlsx", ".docx", ".pptx"]:
        if ext == ".xlsx":
            lines.append(excel(path, report, t))
        else:
            from markitdown import MarkItDown

            md = MarkItDown(enable_plugins=False).convert(str(path)).text_content
            md = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", md)
            lines.append(
                re.sub(
                    r"<!-- Slide number: (\d+) -->", "## " + t("幻灯片") + r" \1", md
                )
            )
        if cfg["extract"]:
            with zipfile.ZipFile(path) as z:
                for name in z.namelist():
                    if "/media/" in name and not name.endswith("/"):
                        image(z.read(name), name)
    else:
        image(path.read_bytes(), t("原图"))
    body = "\n\n".join(lines).strip()
    if not body:
        warnings.append(t("未提取到内容，请检查文件或开启图片提取"))
    report["status"] = "completed_with_warnings" if warnings else "completed"
    (out / "document.md").write_text(body)
    (out / "report.json").write_text(
        json.dumps(report, ensure_ascii=False, default=str, indent=2)
    )


if __name__ == "__main__":
    convert(Path(sys.argv[1]), Path(sys.argv[2]), json.load(sys.stdin))
