import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import box

sys.path.insert(0, str(Path("engine").resolve()))
from outlines import parse, shape
from topology import adjacency, match_shoulder, shoulders


class FrameShoulders(unittest.TestCase):
    stem = adjacency(parse("M0 0 L60 0 L60 200 L65 230 L0 265 Z"))
    fold = adjacency(parse("M65 230 L220 230 L220 200 L60 200 Z"))
    target = parse("M0 0 L0 265 L65 230 L220 230 L220 200 L60 200 L60 0 Z")
    seam = np.array([[60, 200], [65, 230]])

    def test_corner_roles_survive_reversed_outline(self):
        (donor,) = shoulders(self.stem, self.fold, shared=True)
        graph = adjacency(self.target)
        targets = list(shoulders(graph, graph))
        self.assertEqual(len(targets), 1)
        np.testing.assert_array_equal(donor, self.seam)
        np.testing.assert_array_equal(
            match_shoulder(donor + [-6, 8], targets, shape(self.target)), self.seam
        )

    def test_no_shared_bridge(self):
        graph = adjacency(self.target)
        self.assertFalse(list(shoulders(graph, graph, shared=True)))

    def test_reject_ambiguous_or_distant(self):
        ink = box(0, 0, 300, 300)
        self.assertIsNone(match_shoulder(self.seam, [self.seam, self.seam + 30], ink))
        self.assertIsNone(match_shoulder(self.seam, [self.seam + 60], ink))

    def test_reject_bridge_through_counter(self):
        ink = shape(self.target).difference(box(59, 203, 66, 205))
        self.assertIsNone(match_shoulder(self.seam, [self.seam], ink))


class CoveredFrameHead(unittest.TestCase):
    def test_short_shoulders_and_spurs_have_same_cap_anchor(self):
        from shapely.geometry import Polygon
        from topology import frame_head

        fold = Polygon([(60, 140), (72, 170), (300, 170), (300, 140)])
        for low, cap, spike in [
            ((0, 148), (10, 199), (18, 295)),
            ((0, 171), (25, 194), (102, 294)),
        ]:
            clean = [(0, 0), low, cap, (72, 170), (60, 140), (60, 0)]
            for points in [clean, list(reversed(clean)), [*clean[:2], spike, *clean[2:]]]:
                stem = Polygon(points)
                self.assertTrue(stem.is_valid)
                self.assertEqual(frame_head(stem, fold), cap)
                self.assertEqual(stem.bounds[3] > cap[1] + .1, spike in points)
            self.assertIsNone(frame_head(Polygon(clean), box(72, 140, 300, 170)))

    def test_through_crossing_has_no_shared_serif_return(self):
        from shapely.geometry import Polygon
        from topology import frame_head

        stem = Polygon([(0, 0), (0, 195), (54, 170), (60, 120), (60, 0)])
        self.assertIsNone(frame_head(stem, box(60, 140, 300, 170)))

    def test_hook_uses_preceding_fold_to_anchor_its_head(self):
        from shapely.geometry import Polygon
        from topology import shoulder_anchor

        cap = (452.608, 330.752)
        outer, inner = (507.904, 306.176), (495.616, 275.456)
        fold = Polygon([outer, (700, outer[1]), (700, inner[1]), inner])
        for spike in ([], [(543.744, 453.632)]):
            hook = Polygon([(432, 0), (432, 309), *spike, cap, outer, inner, (495, 0)])
            self.assertEqual(shoulder_anchor(["横折钩", "竖弯钩"], [fold, hook], 1), cap)
