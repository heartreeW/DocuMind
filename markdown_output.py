"""Offline language selection and Markdown formatting for generated content only."""

import re
from uuid import uuid4

from langdetect import DetectorFactory, LangDetectException, detect

LOCALES = ("zh-CN", "en", "ja", "fr", "it", "de", "zh-TW")
DetectorFactory.seed = 0


def detect_language(text):
    # Short CJK text is often misidentified by statistical language models.
    sample = text[:12000]
    han = len(re.findall("[一-鿿]", sample))
    kana = len(re.findall("[ぁ-ヿ]", sample))
    latin = len(re.findall("[a-zA-ZÀ-ÿ]", sample))
    if kana and (han + kana) * 3 >= latin:
        return "ja"
    if han and han * 3 >= latin:
        traditional = "體臺灣國語頁圖檔處轉換識別與數據測試閱這裡後為開關學習閱讀書發現資訊軟體應該會對檢輸報來說時請優質結構視覺擷取簡標題單設名稱權線說明顯實傳統網產業個樣將還原龍門風雲長寫歡廣"
        simplified = "体台湾国语页图档处转换识别与数据测试阅这里后为开关学习阅读书发现资讯软体应该会对检输报来说时请优质结构视觉撷取简标题单设名称权线说明显实传统网产业个样将还原龙门风云长写欢广"
        score = sum(sample.count(c) for c in set(traditional) - set(simplified))
        score -= sum(sample.count(c) for c in set(simplified) - set(traditional))
        if score:
            return "zh-TW" if score > 0 else "zh-CN"
    try:
        code = detect(sample)
    except LangDetectException:
        code = ""
    if han and han * 3 >= latin:
        return "zh-TW" if code == "zh-tw" else "zh-CN"
    return code if code in ("en", "fr", "de", "it", "ja") else "en"


def page_label(words, lang, n):
    if lang in (0, 6):
        return f"第 {n} {words['页码'][lang]}"
    if lang == 2:
        return f"{n} ページ"
    return f"{words['页码'][lang]} {n}"


class Labels:
    """Defer labels until native text and OCR are both available, even in tables."""

    def __init__(self, words, cfg):
        self.words = words
        self.choice = cfg.get("labelLanguage", "auto")
        self.interface = LOCALES[cfg.get("lang", 1)]
        self.prefix = uuid4().hex
        self.samples = []
        self.remaining = 12000

    def sample(self, text):
        if self.remaining and text.strip():
            piece = text[: self.remaining]
            self.samples.append(piece)
            self.remaining -= len(piece)

    def token(self, key, n=0):
        return f"{self.prefix}{key}:{n};"

    def render(self, body, report):
        locale = self.choice
        if locale == "interface":
            locale = self.interface
        elif locale not in LOCALES:
            locale = detect_language("\n".join(self.samples))
        report["labelLanguage"] = locale
        lang = LOCALES.index(locale)

        def label(match):
            key, n = match.groups()
            if key == "页码":
                return page_label(self.words, lang, n)
            value = self.words[key][lang]
            return value if n == "0" else f"{value} {n}"

        return re.sub(self.prefix + r"([^:]+):(\d+);", label, body)


def _arrow(gray, x1, x2, y):
    """Require a visible horizontal shaft and a tapered head between two nodes."""
    gap = x2 - x1
    left, right = int(x1 + gap * 0.22), int(x2 - gap * 0.22)
    pad = min(int(gap * 0.1), y, gray.height - 1 - y)
    if pad < 5 or right - left < 20:
        return ""
    pixels = gray.load()
    background = pixels[(left + right) // 2, y - pad]
    threshold = background - 38
    # The labels can sit slightly above or below the connecting arrow.
    best = (0, 0, 0)
    for yy in range(y - pad // 2, y + pad // 2 + 1):
        start = left
        for x in range(left, right + 1):
            if x == right or pixels[x, yy] > threshold:
                if x - start > best[0]:
                    best = x - start, start, yy
                start = x + 1
    length, start, _ = best
    if length < gap * 0.12 or length > gap * 0.54:
        return ""
    widths = [
        sum(pixels[x, row] <= threshold for row in range(y - pad, y + pad + 1))
        for x in range(start, start + length)
    ]
    peak = max(widths)
    shaft = sorted(widths)[length // 2]
    if peak < max(shaft * 1.8, 5) or peak >= 2 * pad:
        return ""
    for arrow, profile in (("→", widths), ("←", widths[::-1])):
        head = profile.index(peak)
        if (
            0.55 * length < head < length - 2
            and profile[-1] < peak * 0.6
            and max(profile[: head // 2]) <= shaft * 1.4
        ):
            return arrow
    return ""


def simple_flow(rows, image):
    """Only reconstruct a single aligned row of nodes, with optional title/footer."""
    if not 3 <= len(rows) <= 40 or any(
        not (0 <= r["x"] <= 1 and 0 <= r["y"] <= 1) for r in rows
    ):
        return None
    ordered = sorted(rows, key=lambda r: r["y"])
    first, last = ordered[0], ordered[-1]
    title = first["text"] if ordered[1]["y"] - first["y"] > 0.13 else ""
    footer = last["text"] if last["y"] - ordered[-2]["y"] > 0.13 else ""
    nodes = ordered[int(bool(title)) : len(rows) - int(bool(footer))]
    if len(nodes) < 3 or nodes[-1]["y"] - nodes[0]["y"] > 0.22:
        return None
    groups = []
    for row in sorted(nodes, key=lambda r: r["x"]):
        if not groups or row["x"] - groups[-1][0]["x"] > 0.055:
            groups.append([])
        groups[-1].append(row)
    if not 3 <= len(groups) <= 8:
        return None
    gray = image.convert("L")
    gray.thumbnail((1600, 1600))
    centers = [
        (
            sum(r["x"] for r in g) / len(g) * gray.width,
            sum(r["y"] for r in g) / len(g) * gray.height,
        )
        for g in groups
    ]
    parts = []
    for i, group in enumerate(groups):
        if i:
            left, a = centers[i - 1]
            right, b = centers[i]
            if right - left < 0.09 * gray.width or abs(a - b) > 0.06 * gray.height:
                return None
            arrow = _arrow(gray, left, right, round((a + b) / 2))
            if not arrow or (i > 1 and arrow != parts[1]):
                return None
            parts.append(arrow)
        parts.append(" ".join(r["text"] for r in sorted(group, key=lambda r: r["y"])))
    return title, "\n\n".join(
        filter(None, ["## " + title if title else "", " ".join(parts), footer])
    )
