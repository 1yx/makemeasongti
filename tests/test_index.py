"""Prefix indexing must preserve all candidates, including their order."""

import unittest
from itertools import product

from songti.cut.retrieval.order_index import SequenceIndex, SpanIndex


class LookupTests(unittest.TestCase):
    def test_matches_slow_scan_including_overlaps_and_missing_measurements(self):
        donors = {
            "later": ("h", "h", "h", "v", "h", None, "h", "h"),
            "first": ("h", "h", "v", "h", "v", "h"),
            "gap": (None, "h", "h", None, "v"),
        }
        db = SpanIndex(donors)
        for width in range(1, 8):
            for key in product(("h", "v"), repeat=width):
                want = tuple(
                    (name, i)
                    for name, row in donors.items()
                    for i in range(len(row))
                    if row[i : i + width] == key
                )
                self.assertEqual(db[key], want)
        self.assertEqual(db.get(("h", None, "h")), ())
        self.assertEqual(db.get(("x",), "missing"), "missing")
        self.assertEqual(db.get(("v", "v", "v", "v", "v"), "missing"), "missing")

    def test_same_trajectory_merges_roles_in_stable_order(self):
        h = dict(start=[4, 4], curveList=[dict(command="h", parameterList=[70])])
        labels = {"k": dict(glyph=dict(strokes=[h])), "l": dict(glyph=dict(strokes=[h]))}
        name = ("横", "k", 0)
        other = ("横", "l", 0)
        db = SequenceIndex({"models": labels}, {"B": (name, None, name), "A": (other, other)})
        self.assertEqual(db.get((name,)), (("A", 0), ("A", 1), ("B", 0), ("B", 2)))
        self.assertEqual(db.get((name, other)), (("A", 0),))
        self.assertEqual(db.get((("横", "unused", 0),)), ())
