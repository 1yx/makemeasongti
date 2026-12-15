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
