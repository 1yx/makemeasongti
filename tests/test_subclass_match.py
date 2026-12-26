import unittest

import numpy as np
from shapely.geometry import box

from songti.cut.features.contour_model import register
from songti.cut.features.outline_gate import OutlineGate
from songti.cut.features.subclass_match import native_stem, retry_order


class SubclassMatch(unittest.TestCase):
    def setUp(self):
        self.vec = ["垂竖", "无", "无", "无", "无"]
        self.gate = OutlineGate.__new__(OutlineGate)
        self.gate.members = {("竖", tuple(self.vec)): [0, 1]}
        self.gate.models = {}
        self.gate.labels = [[k, "竖", self.vec, 1] for k in "甲乙"]
        self.gate.records = [register(box(0, 0, 68, 400), "垂竖")] * 2

    def compare(self, cut, ink):
        return self.gate.compare("丙", "竖", self.vec, cut, [], ink=ink)

    def test_thin_original_vs_artificial_cut(self):
        cut = box(0, 0, 56, 400)
        ink = cut.union(box(-50, 230, 150, 260))
        row = self.compare(cut, ink)
        self.assertEqual(row["reason"], "")
        self.assertEqual(row["widths"], [56])
        self.assertGreater(row["native_stem"]["exposed"], 200)
        for source in (None, box(0, 0, 68, 400), box(-12, 0, 56, 400)):
            self.assertEqual(self.compare(cut, source)["reason"], "笔身粗细异常")

    def test_disjoint_support_and_damaged_stem(self):
        cut = box(0, 0, 56, 400)
        ink = box(-20, 0, 56, 200).union(box(0, 200, 76, 400))
        self.assertEqual(self.compare(cut, ink)["reason"], "笔身粗细异常")
        bad = cut.union(box(56, 100, 110, 130))
        self.assertTrue(self.compare(bad, bad)["reason"])
        tiny = box(0, 0, 24, 400)
        self.assertTrue(self.compare(tiny, tiny)["reason"])

    def test_fold_keeps_horizontal_width_check(self):
        poly = box(0, 0, 56, 400).union(box(-300, 370, 56, 400))
        record = register(poly, "横垂折")
        model = (None, None, np.array([30, 68]), np.array([9, 9]))
        self.assertIsNotNone(native_stem(poly, poly, "横垂折", model, record))
        wide = poly.union(box(-300, 350, 56, 400))
        self.assertIsNone(native_stem(wide, wide, "横垂折", model, register(wide, "横垂折")))

    def test_interleaved_subclasses(self):
        matches = [dict(slots=[1, 2]), dict(slots=[3])]

        def options(m, s):
            return [(label, m["slots"]) for label in range(s)]

        trials = list(retry_order({3, 1, 2}, matches, options))
        self.assertEqual([t[0] for t in trials], [1, 2, 3, 2, 3, 3])

    def test_frame_expectation_requires_same_contiguous_donor(self):
        from songti.cut.features.subclass_match import frame_heads

        names = ["撇", "竖", "横折"]
        frame = dict(slots=[1, 2, 3], outline_classes=[None, "垂竖 · 直 · 有 · 有 · 无", None])
        self.assertEqual(list(frame_heads(names, [frame])), [2])
        self.assertFalse(list(frame_heads(["横", "竖", "横折"], [frame])))
        self.assertFalse(
            list(
                frame_heads(names, [dict(slots=[2], outline_classes=frame["outline_classes"][1:2])])
            )
        )
