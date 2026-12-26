import unittest

from shapely.geometry import Polygon, box

from songti.cut.features.corner_profile import evidence, profile


class CornerProfileTests(unittest.TestCase):
    def setUp(self):
        self.bar = box(0, 0, 320, 30)
        self.refs = [profile(box(0, 0, width, 30)) for width in [420, 550, 710]]
        self.row = dict(features=["齐横", "无", "无", "无", "无"], reason="局部差异")

    def check(self, poly, ink, others=()):
        return evidence(self.row, poly, poly, ink, self.refs, others)

    def test_arm_length_and_contour_direction(self):
        reversed_bar = Polygon(list(self.bar.exterior.coords)[::-1])
        self.assertEqual(self.check(reversed_bar, self.bar)["votes"], 3)
        upright = box(0, 0, 30, 320)
        self.assertIsNone(self.check(upright, upright))
        self.assertIsNone(self.check(self.bar, self.bar, [self.bar]))

    def test_notch_spike_and_missing_evidence(self):
        dent = self.bar.difference(Polygon([(120, 30), (124, 19), (130, 30)]))
        self.assertIsNone(self.check(dent, self.bar))
        spike = self.bar.union(Polygon([(120, 30), (124, 42), (130, 30)]))
        self.assertIsNone(self.check(spike, self.bar))
        self.assertIsNone(self.check(self.bar, None))
        self.refs = self.refs[:1]
        self.assertIsNone(self.check(self.bar, self.bar))

    def test_only_true_crossings_can_overlap(self):
        through = box(145, -100, 185, 120)
        self.assertTrue(self.check(self.bar, self.bar.union(through), [through]))
        end = box(145, 5, 185, 120)
        self.assertIsNone(self.check(self.bar, self.bar.union(end), [end]))

    def test_hard_errors_cannot_be_overridden(self):
        for reason in ("笔画区域重复", "覆盖接缝毛刺", "笔身粗细异常", "缺少同类样本"):
            self.row["reason"] = reason
            self.assertIsNone(self.check(self.bar, self.bar))
