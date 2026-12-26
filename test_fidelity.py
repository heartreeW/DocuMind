import unittest

from fidelity import reading_order, review_fragments, unfaithful, wrong_language


class FidelityTests(unittest.TestCase):
    def test_ambiguous_readings(self):
        findings = review_fragments("文档处理流程\n01\n使用 MarkltDown\nГ\nL\nL\nOCR")
        self.assertEqual([item["text"] for item in findings], ["MarkltDown", "Г", "L"])
        self.assertFalse(review_fragments("PDF\n02\n提取图片"))

    def test_translated_caption(self):
        source = "文档处理流程 提取文字和结构 提取图片 OCR + 视觉分析"
        description = "The image presents a step-by-step guide to using Markdown."
        self.assertTrue(unfaithful(source, description))
        self.assertTrue(wrong_language(source, description))
        self.assertFalse(unfaithful(source, source))
        self.assertFalse(wrong_language(source, "提取文字和结构 → 提取图片"))

    def test_numbered_columns(self):
        rows = [{"text": "Title", "x": 0.5, "y": 0.1}]
        for n in (3, 1, 2):
            rows.extend(
                [
                    {"text": str(n), "x": n * 0.3, "y": 0.3},
                    {"text": "Item", "x": n * 0.3, "y": 0.6},
                ]
            )
        self.assertEqual(
            reading_order(rows).splitlines(),
            ["Title", "1", "Item", "2", "Item", "3", "Item"],
        )

    def test_sensitive_values(self):
        for left, right in [
            (
                "手动整理 50 分钟，增强处理 16 分钟",
                "手动整理 16 分钟，增强处理 50 分钟",
            ),
            ("转化率 8.6%", "转化率 86%"),
            ("使用 MarkItDown", "使用 MarkltDown"),
            ("先提取文字，再提取图片", "先提取图片，再提取文字"),
            ("2026-12-25", "2026-12-26"),
            ("-20kg", "20kg"),
        ]:
            self.assertTrue(unfaithful(left, right), (left, right))
        self.assertFalse(unfaithful("收入 1,000 元", "收入 1000 元"))
