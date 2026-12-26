import unittest

from fidelity import reading_order, unfaithful, wrong_language


class FidelityTests(unittest.TestCase):
    def test_translated_caption(self):
        source = "文档处理流程 提取文字和结构 提取图片 OCR + 视觉分析"
        description = "The image presents a step-by-step guide to using Markdown."
        self.assertTrue(unfaithful(source, description))
        self.assertTrue(wrong_language(source, description))
        self.assertFalse(unfaithful(source, source))
        self.assertFalse(wrong_language(source, "提取文字和结构 → 提取图片"))

    def test_numbered_columns(self):
        rows = [dict(text="Title", x=0.5, y=0.1)]
        for n in (3, 1, 2):
            rows.extend(
                [
                    dict(text=str(n), x=n * 0.3, y=0.3),
                    dict(text="Item", x=n * 0.3, y=0.6),
                ]
            )
        self.assertEqual(
            reading_order(rows).splitlines(),
            ["Title", "1", "Item", "2", "Item", "3", "Item"],
        )
