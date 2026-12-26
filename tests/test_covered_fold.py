import sys
import unittest
from pathlib import Path

from shapely.affinity import translate
from shapely.geometry import Polygon, box

sys.path.insert(0, str(Path("engine").resolve()))
from audit import covered_fold


class CoveredFoldTests(unittest.TestCase):
    def setUp(self):
        self.points = [
            (0, 0),
            (-300, 0),
            (-290, 30),
            (-8, 30),
            (2, 40),
            (62, -20),
            (62, -220),
            (46, -230),
            (0, -230),
        ]
        self.p = Polygon(self.points)
        self.q = Polygon([(2, 40), (62, -20), (110, -30), (110, 30), (25, 88)])
        self.ink = self.p.union(self.q)
        self.line = [(-286, 15), (-15, 15), (20, 12), (31, 0), (31, -215)]

    def test_shared_seam_below_elbow(self):
        for points in (
            self.points,
            self.points[::-1],
            self.points[3:] + self.points[:3],
            [(-150, 0), *self.points[1:], self.points[0]],
        ):
            evidence = covered_fold(Polygon(points), self.line, self.ink, [self.q])
            self.assertEqual(evidence["depth"], 20)
            self.assertEqual(evidence["stem_width"], 62)

    def test_disjoint_nearby_partial_and_overlapping_neighbors(self):
        for others in (
            [],
            [translate(self.q, 0.01)],
            [translate(self.q, -1)],
            [self.q.intersection(box(12, -50, 130, 100))],
        ):
            self.assertIsNone(covered_fold(self.p, self.line, self.ink, others))

    def test_no_missing_ink_or_outside_median(self):
        for ink in (
            self.ink.difference(box(1, -160, 30, -155)),
            self.ink.union(box(-175, -30, -150, 5)),
        ):
            self.assertIsNone(covered_fold(self.p, self.line, ink, [self.q]))
        for line in (
            self.line[:-1],
            [(-250, 15), *self.line[1:]],
            [self.line[0], (-20, -5), self.line[-1]],
        ):
            self.assertIsNone(covered_fold(self.p, line, self.ink, [self.q]))

    def test_defects_even_when_source_supports_them(self):
        for p in (
            self.p.difference(box(-10, -70, 4, -60)),
            self.p.difference(box(20, -240, 30, -225)),
            self.p.union(Polygon([(61, -23), (70, -17), (61, -20)])),
        ):
            self.assertIsNone(covered_fold(p, self.line, p.union(self.q), [self.q]))
        pts = self.points.copy()
        pts[5] = (62, -65)
        p = Polygon(pts)
        q = Polygon([pts[4], pts[5], (110, -70), (110, 30), (25, 88)])
        self.assertIsNone(covered_fold(p, self.line, p.union(q), [q]))
