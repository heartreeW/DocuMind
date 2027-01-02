"""Reconstruct printed test labels, without loading an OCR engine."""

import unittest

from check_replay import corpus, report
from spacing_review import flag_spacing
from test_spacing_review import sample


class ReplayTests(unittest.TestCase):
    def test_recorded_anchors_and_control_words(self):
        result = report(corpus())
        self.assertEqual(result["wrong_suggestions"], 0)
        self.assertEqual(result["misplaced"], 0)
        for row in result["rows"]:
            with self.subTest(case=row):
                if row["previously_flagged"] is not None:
                    self.assertTrue(row["located_error"])
                if row["previously_flagged"] is False:
                    self.assertEqual(len(row["findings"]), 1)
                    self.assertNotIn("suggestion", row["findings"][0])
                if row["group"] == "words" or (
                    row["group"] == "paired"
                    and row["source"] in ("Shelflol", "Shelf101")
                ):
                    self.assertFalse(row["findings"])
        self.assertEqual(result["summary"]["mac"]["recovered"], 2)
        self.assertEqual(result["summary"]["win"]["recovered"], 1)
        self.assertGreaterEqual(result["summary"]["variant"]["located"], 15)

    def test_no_extra_anchor_on_duplicate_or_already_flagged_text(self):
        image = sample("Panelo1", "tibi", 27)
        word = "Panelol"
        row = {"text": word, "bounds": [0, 0, 1, 1]}
        for text, layout in [
            (word, [row, row]),
            (word + "\n" + word, [row]),
            (word + "\nOther " + word, [row]),
        ]:
            checks = []
            flag_spacing(image, layout, text, checks)
            self.assertEqual(checks, [])
        checks = [{"text": word, "reason": "ambiguousLetter"}]
        flag_spacing(image, [row], word, checks)
        self.assertEqual(len(checks), 1)
