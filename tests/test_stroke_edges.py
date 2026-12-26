import unittest
from math import isclose

import numpy as np
from shapely.geometry import box

from bench.horizontal_ab import Native, contact_intrusions
from bench.horizontal_vectors import Segment
from bench.stroke_edges.assessment import eligible, segments
from bench.stroke_edges.contact import Neighbors, crossings
from bench.stroke_edges.distribution import Limits, Series
from bench.stroke_edges.metrics import inspect, measure
from bench.stroke_edges.partition import decompose


class OutlineEdges(unittest.TestCase):
    def test_vertical_phase_independent_of_start_and_traversal(self):
        a = "M0 100 L20 100 L20 0 L0 0 Z"
        b = "M20 0 L20 100 L0 100 L0 0 Z"
        for p in (a, b):
            edges = decompose("竖", p, [[10, 100], [10, 0]], Native(a))
            self.assertEqual([e[0].a for e in edges], [20 + 100j, 20 + 0j, 0j, 100j])

    def test_subdivision_independent_bow_and_tangents(self):
        one = measure([Segment(0j, 10 + 0j, 5 + 2j)])
        pieces = measure(
            [Segment(0j, 5 + 1j, 2.5 + 1j), Segment(5 + 1j, 10 + 0j, 7.5 + 1j)]
        )
        self.assertEqual(one, pieces)
        self.assertEqual(one["bow"], 10)
        corner = measure([Segment(0j, 5 + 1j), Segment(5 + 1j, 10 + 0j)])
        self.assertGreater(corner["turn"], 20)

    def test_two_exposed_sides_around_partial_contact(self):
        neighbors = Neighbors(
            ["M0 0 L100 0 L100 -10 L0 -10 Z", "M30 0 L30 10 L70 10 L70 0 Z"]
        )
        edge = inspect([Segment(0j, 100 + 0j)], neighbors, 1)
        self.assertEqual(edge["sources"], [2])
        self.assertEqual([cmd[0] for cmd in edge["path"]], ["?", "2", "?"])
        r = {"name": "横", "five": ["齐横", "无", "无", "无", "无"], "edges": [edge]}
        self.assertEqual(len(list(segments(r, 0))), 2)
        edge = inspect([Segment(30 + 0j, 70 + 0j)], neighbors, 1)
        self.assertEqual(edge["visible"], [])

    def test_opposite_rails_required_for_crossing(self):
        horizontal = box(0, 0, 100, 20)
        vertical = box(40, -30, 60, 50)
        top = Segment(40 + 20j, 60 + 20j)
        bottom = Segment(60 + 0j, 40 + 0j)

        def trace(other):
            result = crossings(
                horizontal,
                [[top], [bottom]],
                1,
                [(p.bounds, p) for p in (horizontal, other)],
            )
            return [s.source for e in result for s in e]

        self.assertEqual(trace(vertical), ["X2", "X2"])
        self.assertEqual(trace(box(40, 10, 60, 50)), ["?", "?"])

    def test_bent_vertical_stroke_has_horizontal_overlap(self):
        raw = "M40 10 L40 -20 L20 -10 L20 -100 L0 -100 L0 0 L-10 10 Z"
        neighbor = "M40 10 L40 -20 L20 -10 L0 0 L-10 10 Z"
        bent = "M20 -6 L20 -100 L0 -100 L0 0 L12 -6 Z"
        edges = decompose("竖", bent, [[10, -10], [10, -100]], Native(raw))
        overlaps = contact_intrusions(edges, [neighbor, bent], 2, horizontal=False)
        self.assertEqual(sum(r[2] for r in overlaps), 16)

    def test_same_direction_is_not_shared(self):
        a = "M0 0 L100 0 L100 -10 L0 -10 Z"
        self.assertFalse(
            inspect([Segment(0j, 100 + 0j)], Neighbors([a, a]), 1)["sources"]
        )


class IndependentReferenceTests(unittest.TestCase):
    def test_quantile_drops_every_stroke_in_same_character(self):
        pairs = [(i, str(i % 5)) for i in range(105)]
        s = Series(pairs)
        for c in ("0", "1", "2", "unseen"):
            for q in (0, 0.25, 0.5, 0.75, 1):
                expected = np.quantile([x for x, k in pairs if k != c], q)
                self.assertTrue(isclose(s.quantile(c, q), expected))

    def test_direction_wrap_and_reversal(self):
        rows = [
            (str(i), {"dir": 179 if i % 2 else -179, "bow": 0, "turn": 0})
            for i in range(22)
        ]
        limits = Limits(rows)
        self.assertFalse(limits.check("0", dict(rows[0][1], dir=180))[3])
        self.assertIn("方向", limits.check("0", dict(rows[0][1], dir=0))[3])

    def test_distinct_character_floor_and_curve_only_pool(self):
        flat = {"dir": 0, "turn": 0, "bow": 0}
        curve = {**flat, "bow": 1}
        self.assertEqual(Limits([("甲", flat)] * 45).check("乙", flat), [1])
        self.assertEqual(
            Limits([(str(i), flat) for i in range(20)]).check("0", flat), [19]
        )
        rows = [(str(i), flat) for i in range(100)] + [
            (str(i + 100), curve) for i in range(20)
        ]
        self.assertEqual(Limits(rows).check("甲", curve)[1], 1)

    def test_exclusions_do_not_become_references(self):
        r = {"rejected": False, "bugs": []}
        ok = {"state": "通过"}
        self.assertTrue(eligible(ok, r))
        self.assertFalse(eligible({"state": "验收待复核"}, r))
        for reason in ("rejected", "bugs", "overlap", "error"):
            self.assertFalse(eligible(ok, {**r, reason: True}))
