"""A two-way crossing can be completed only where the ink has two owners."""

import unittest

from shapely.geometry import LineString, Polygon, box

from songti.repair.bridges import alternatives, paired_terminal, transverse
from songti.repair.landing import exposed_seams
from songti.repair.shapes import poly


class CrossingOwnership(unittest.TestCase):
    def setUp(self):
        self.bar = box(0, 80, 200, 120)
        self.stem = box(80, 0, 120, 200)
        self.chord = LineString([(80, 120), (120, 120)])
        self.notch = Polygon([(80, 120), (100, 109), (120, 120)])
        self.horizontal = LineString([(10, 100), (190, 100)])
        self.vertical = LineString([(100, 185), (100, 25)])

    def crossing(self, neighbor, *, remove=False):
        cut = self.bar - self.notch
        original, revision = (self.bar, cut) if remove else (cut, self.bar)
        parts = [original, self.stem, neighbor]
        x1, y1, x2, y2 = neighbor.bounds
        axes = [self.horizontal, self.vertical, LineString([(x1, y1), (x2, y2)])]
        return transverse(0, self.chord, revision, axes, parts)

    def test_fill_cannot_give_an_area_three_owners(self):
        self.assertIsNone(self.crossing(box(93, 111, 105, 160)))
        self.assertIsNone(self.crossing(box(94, 118, 99, 125)))

    def test_edge_contact_and_unrelated_ink_are_safe(self):
        self.assertEqual(self.crossing(box(93, 120, 105, 160)), 1)
        self.assertEqual(self.crossing(box(300, 300, 400, 400)), 1)

    def test_reducing_a_triple_overlap_is_not_blocked(self):
        self.assertEqual(self.crossing(box(93, 111, 105, 160), remove=True), 1)


def join_tips(*, contact, straight):
    # A pair of horizontal ends. One protrudes into the other.
    left = "M 0 0 L 0 40 L 100 40 L 118 20 L 100 0 Z"
    right = "M 100 0 L 100 40 L 200 40 L 200 0 Z"
    if not straight:
        right = "M 100 0 L 118 20 L 100 40 L 200 40 L 200 0 Z"
    base = 108 if contact else 270
    third = f"M {base} 8 L {base} 110 L {base + 15} 110 L {base + 15} 8 Z"
    nodes = {(0, 0), (0, 40), (100, 0), (100, 40), (200, 0), (200, 40)}
    paths = [left, right, third]
    traces = [[[10, 20], [87, 20]], [[122, 20], [180, 20]], [[base + 7, 100], [base + 7, 14]]]
    parts = list(map(poly, paths))
    if straight:
        return exposed_seams(0, paths, traces, parts, nodes, {"lines": set()})
    chord, _, changed = next(alternatives(left, nodes))
    return paired_terminal(
        0, chord, changed, paths, traces, list(map(LineString, traces)), parts, nodes
    )


class TerminalOwnership(unittest.TestCase):
    def test_an_exposed_edge_is_ambiguous_if_a_third_stroke_also_covers_the_patch(self):
        self.assertIsNotNone(join_tips(contact=False, straight=True))
        self.assertIsNone(join_tips(contact=True, straight=True))

    def test_a_pair_may_exchange_its_seam_only_outside_other_ink(self):
        self.assertIsNotNone(join_tips(contact=False, straight=False))
        self.assertIsNone(join_tips(contact=True, straight=False))
