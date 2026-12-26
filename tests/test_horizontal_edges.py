import unittest

import numpy as np

from bench.horizontal_edges import decompose, partition
from engine.outlines import parse


class HorizontalPartitions(unittest.TestCase):
    def check_parts(self, path, expected, bottom, joined):
        p = parse(path)[0][0]
        for trial in (p, p[::-1], np.roll(p, 2, axis=0) * 2):
            edges, b, j = partition(trial)
            self.assertEqual((len(edges), b, j), (expected, bottom, joined))
            for i, edge in enumerate(edges):
                np.testing.assert_array_equal(edge[0], edges[i - 1][-1])
            self.assertEqual(sum(len(e) - 1 for e in edges), len(p))

    def test_plain_and_head_contact(self):
        self.check_parts("M0 30 L100 30 L100 0 L0 0 Z", 4, 2, False)
        self.check_parts("M10 30 L100 30 L100 0 L0 0 L10 15 Z", 5, 2, False)

    def test_short_top_and_smooth_join(self):
        self.check_parts(
            "M0 30 L20 30 L46 64 Q76 42 100 16 Q95 0 80 0 L0 0 Z", 6, 4, True
        )

    def test_tilted_return_can_extend_past_tip(self):
        self.check_parts(
            "M0 30 L200 80 L230 120 Q270 105 300 85 Q302 69 272 68 L0 0 Z", 6, 4, True
        )

    def test_lift_and_visible_bevel(self):
        self.check_parts("M0 40 L200 65 L205 52 L40 10 Q35 0 20 0 Z", 5, 2, False)
        self.check_parts("M0 30 L200 30 L250 20 Q245 0 225 0 L0 0 Z", 5, 3, True)

    def test_no_fake_edges(self):
        with self.assertRaises(ValueError):
            decompose("M0 0 L2 2 Z")

    def test_shared_and_intruding_edges_are_distinct(self):
        from shapely.geometry import box

        from bench.horizontal_edges import contact_spans

        neighbor = [(1, box(0, 0, 20, 20))]
        common = contact_spans([[0, 0], [20, 0]], neighbor)
        intrusion = contact_spans([[0, 0], [10, 10]], neighbor)
        self.assertEqual(common[0]["inside"], 0)
        self.assertGreater(intrusion[0]["inside"], 14)
        self.assertEqual(contact_spans([[20, 20], [50, 50]], neighbor), [])

    def test_exposed_straight_or_curved_flank(self):
        from bench.horizontal_edges import compare_prefix

        few = compare_prefix(np.array([[0, 100], [60, 40], [80, 0]]), 0.5, 30, 0.025)
        self.assertAlmostEqual(few["visible"]["bow"], 0)
        self.assertTrue(few["visible"]["ok"])
        self.assertTrue(few["visible"]["line"])
        points = parse("M0 100 Q 31 71 60 40 L 80 0 L 0 0 Z")[0][0][:-1]
        result = compare_prefix(points, 0.60, 30, 0.025)
        self.assertFalse(result["whole"]["ok"])
        self.assertTrue(result["visible"]["ok"])
