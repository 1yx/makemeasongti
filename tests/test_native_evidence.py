import unittest

from shapely.geometry import Polygon, box

from engine.joint_regions import restore_projections
from engine.native_evidence import cap, horizontal, rare


class NativeEvidenceTests(unittest.TestCase):
    def test_short_bar_requires_real_shared_edge(self):
        p = Polygon([(0, 0), (0, 30), (16, 30), (50, 75), (105, 16), (92, 0)])
        neighbor = box(-80, -90, 0, 130)
        self.assertEqual(horizontal(p, p.union(neighbor), [neighbor]), (30, 16))
        self.assertIsNone(horizontal(p, p, []))
        clipped = p.difference(box(45, 65, 60, 90))
        self.assertIsNone(horizontal(clipped, p.union(neighbor), [neighbor]))

    def test_arm_peak_excludes_taller_entry(self):
        p = Polygon(
            [
                (0, 0),
                (0, 300),
                (60, 300),
                (60, 30),
                (160, 30),
                (200, 76),
                (270, 16),
                (250, 0),
            ]
        )
        self.assertIsNotNone(cap(p, p, 0, 30))
        self.assertIsNone(cap(p, p.union(box(160, 0, 300, 160)), 0, 30))

    def test_rare_needs_converging_arm_and_straight_rails(self):
        p = Polygon(
            [
                (0, 500),
                (60, 500),
                (60, 100),
                (210, 165),
                (216, 150),
                (18, 5),
                (0, 0),
                (-32, 53),
                (0, 72),
            ]
        )
        self.assertTrue(rare("竖提", "垂竖提", p, p))
        dent = p.difference(box(40, 200, 70, 280))
        self.assertFalse(rare("竖提", "垂竖提", dent, dent))
        self.assertFalse(rare("横折折折", "稀有轮廓", p, p))
        self.assertFalse(rare("横", "倾横", p, p))

    def test_spike_restores_notched_stem_without_extra_ink(self):
        bar = box(0, 0, 300, 30)
        stem = box(120, -100, 180, 180)
        spike = Polygon([(171, 30), (180, 30), (180, 160)])
        notch = spike.intersection(box(120, 100, 180, 180))
        damaged = [bar.union(spike), stem.difference(notch)]
        proposals = list(restore_projections(damaged, {0}, ["横", "竖"]))
        self.assertTrue(
            any(
                change[0].equals(bar) and change[1].equals(stem)
                for _, change in proposals
            )
        )
