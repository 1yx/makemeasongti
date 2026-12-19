import unittest

import numpy as np
from shapely.geometry import LineString, box
from shapely.ops import unary_union

from engine.joint_regions import aligned_guides, ordered_stack, parallel_slots
from engine.region_retry import local_candidates


class JointRegionTests(unittest.TestCase):
    def test_stacked_bars_retain_both_crossings(self):
        shaft = box(120, 0, 180, 300)
        upper = box(0, 200, 300, 230)
        lower = box(0, 70, 300, 100)
        parts = [lower, upper, shaft]
        [(_, assignment)] = ordered_stack(parts, {0, 1, 2}, ["横", "横", "竖"])
        self.assertTrue(assignment[0].equals(upper))
        self.assertTrue(assignment[1].equals(lower))
        self.assertTrue(assignment[2].equals(shaft))
        for i in (0, 1):
            self.assertEqual(assignment[2].intersection(assignment[i]).area, 1800)

    def test_do_not_mix_unrelated_columns(self):
        parts = [box(0, 0, 220, 30), box(280, 200, 560, 230)]
        self.assertFalse(list(parallel_slots(parts, {0, 1}, ["横", "横"])))
        self.assertFalse(
            list(
                parallel_slots(
                    [parts[0], parts[0], parts[1]], {0, 2}, ["横", "点", "横"]
                )
            )
        )

    def test_adjacent_vertical_slots_are_left_to_right(self):
        left = box(0, 0, 60, 300)
        right = box(140, 0, 200, 300)
        [(_, assignment)] = parallel_slots([right, left], {0, 1}, ["竖", "竖"])
        self.assertTrue(assignment[0].equals(left))
        self.assertTrue(assignment[1].equals(right))

    def test_fragmented_bar_and_touching_tip(self):
        bar = box(0, 0, 480, 30)
        stem = box(120, -150, 180, 180)
        tip = box(70, -125, 120, 30)
        split = bar.difference(stem.union(tip))
        parts = [split, stem, tip]
        trials = list(local_candidates(parts, {0}, ["横", "竖", "撇"], joint=True))
        self.assertTrue(
            any(
                a.equals(bar) and b.equals(stem) and c.equals(box(70, -125, 120, 0))
                for _, (a, b, c), _ in trials
            )
        )
        for _, ps, _ in trials:
            self.assertTrue(unary_union(parts).equals(unary_union(ps)))

    def test_guide_follows_reassigned_rail(self):
        bars = [box(0, 200, 300, 230), box(50, 0, 110, 190)]
        guides = [np.array([[0, 15], [300, 15]]), np.array([[150, 180], [150, 0]])]
        new = aligned_guides(bars, ["横", "竖"], [0, 1], guides)
        for g, p in zip(new, bars, strict=True):
            self.assertTrue(p.covers(LineString(g)))
        self.assertGreater(new[0][-1, 0], new[0][0, 0])
        self.assertLess(new[1][-1, 1], new[1][0, 1])
        self.assertEqual(guides[0][0, 1], 15)
