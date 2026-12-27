import unittest

from shapely.geometry import Polygon, box

from songti.cut.features.outline_gate import OutlineGate
from songti.cut.joins.covered_spurs import repairs


class CoveredSpurs(unittest.TestCase):
    # Horizontal entry of 横折 runs back along an overlapping diagonal.
    fold = Polygon(
        [
            (0, 0),
            (-7, -5.3),
            (-1, -0.2),
            (-4, -0.8),
            (36, 31),
            (230, 31),
            (230, -210),
            (170, -210),
            (170, 0),
        ]
    )
    pie = Polygon([(-50, -40), (0, 0), (36, 31), (100, 90), (45, 115), (-90, -15)])
    body = box(105, -210, 230, 31)

    def test_rejoin_shared_diagonal_and_preserve_ink(self):
        for source in (self.fold, Polygon(list(self.fold.exterior.coords)[::-1])):
            fixed, j = next(repairs(source, self.body, [self.pie]))
            self.assertEqual(j, 0)
            self.assertTrue(source.union(self.pie).equals(fixed.union(self.pie)))
            self.assertEqual(fixed.bounds[0], 0)
            self.assertFalse(list(repairs(fixed, self.body, [self.pie])))

    def test_stem_with_a_narrow_side_spike(self):
        stem = Polygon([(0, 0), (60, 0), (60, 250), (74, 261), (60, 251), (54, 294), (0, 320)])
        neighbor = box(52, 240, 98, 280)
        fixed, _ = next(repairs(stem, box(0, 0, 60, 220), [neighbor]))
        self.assertEqual(fixed.bounds[2], 60)
        self.assertEqual(fixed.bounds[3], 320)
        self.assertTrue(fixed.union(neighbor).equals(stem.union(neighbor)))

    def test_keep_exposed_tip_and_body(self):
        self.assertFalse(list(repairs(self.fold, self.body, [])))
        self.assertFalse(list(repairs(self.fold, self.body, [box(0, 0, 40, 35)])))
        self.assertFalse(list(repairs(self.fold, self.fold, [self.pie])))
        cap = Polygon([(0, 0), (60, 0), (60, 250), (74, 280), (0, 310)])
        self.assertFalse(list(repairs(cap, box(0, 0, 60, 220), [box(0, 240, 90, 330)])))

    def test_gate_checks_before_masking(self):
        gate = OutlineGate.__new__(OutlineGate)
        gate.members = {}
        gate.labels = []
        vec = ["横垂折", "无", "有", "有", "无"]
        args = ("测", "横折", vec, self.fold, [(0, 15), (198, 15), (198, -190)])
        self.assertEqual(gate.compare(*args, neighbors=[self.pie])["reason"], "覆盖接缝毛刺")
        self.assertEqual(gate.compare(*args, contacts=[self.pie])["reason"], "覆盖接缝毛刺")
        self.assertNotEqual(gate.compare(*args)["reason"], "覆盖接缝毛刺")

    def test_inset_seam_transfers_exclusive_ink_before_masking(self):
        from songti.cut.joins.covered_spurs import inset_seam

        tip = (561.152, 327.68)
        pie = Polygon([(489.472, 275.456), tip, (600, 360), (560, 405), (489, 321)])
        pts = [
            (489.472, 100),
            (489.472, 392.192),
            (542.72, 368.64),
            (553.7963163, 322.320859),
            tip,
            (553.984, 321.536),
            (553.984, 100),
        ]
        for stem in (Polygon(pts), Polygon(pts[::-1])):
            restored, fixed = inset_seam(pie, stem)
            self.assertGreater(stem.difference(fixed).difference(pie).area, 3)
            self.assertLess(pie.union(stem).symmetric_difference(restored.union(fixed)).area, 0.001)
            self.assertEqual(fixed.bounds[2], 553.984)
            self.assertIsNone(inset_seam(restored, fixed))
            self.assertIsNone(inset_seam(box(400, 200, 600, 400), stem))

    def test_spike_requires_two_continuous_edges(self):
        from songti.cut.joins.covered_spurs import shared_spike

        p = Polygon([(-200, -60), (-25, 25), (0, 0), (0, 34), (10, -10), (40, -40), (30, -60)])
        q = Polygon([(0, 34), (0, 120), (60, 120), (60, -10), (10, -10)])
        for source in (p, Polygon(list(p.exterior.coords)[::-1])):
            fixed, joined, j = shared_spike([source, q], 0)
            self.assertEqual(j, 1)
            self.assertTrue(fixed.union(joined).equals(p.union(q)))
            self.assertEqual(fixed.intersection(joined).area, 0)
            self.assertAlmostEqual(p.area - fixed.area, 170)
            self.assertIsNone(shared_spike([fixed, joined], 0))
            self.assertIsNone(shared_spike([source], 0))
            self.assertIsNone(shared_spike([source, q.intersection(box(-5, -20, 70, 34))], 0))
