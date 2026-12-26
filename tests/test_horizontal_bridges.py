import unittest
from copy import deepcopy

import numpy as np
from shapely.geometry import LineString, MultiLineString, box

from bench.horizontal_bridges import body_bridges, grade, tangent


class BodyBridges(unittest.TestCase):
    def setUp(self):
        self.points = [[0, 0], [30, 0], [60, 0], [100, 0]]
        self.neighbors = [(4, box(30, 0, 60, 80))]
        self.outline = MultiLineString([[(0, 0), (30, 0)], [(60, 0), (80, 0)]])

    def test_clip_at_next_crossing_and_reversed_rail(self):
        for p in (self.points, self.points[::-1]):
            (r,) = body_bridges(p, self.neighbors, self.outline, True)
            self.assertEqual(r["right"]["length"], 20)
            self.assertEqual(r["left"]["length"], 30)
            self.assertEqual(r["angles"], [0, 0])
            self.assertEqual(r["native"], [True, True])
        self.assertFalse(body_bridges(self.points, self.neighbors, self.outline, False))

    def test_crossing_is_not_a_common_boundary(self):
        self.assertFalse(
            body_bridges(self.points, [(4, box(30, -20, 60, 80))], self.outline, True)
        )
        self.assertFalse(
            body_bridges(self.points, [(2, box(0, 0, 30, 70))], self.outline, True)
        )

    def test_missing_side_or_small_reference_set(self):
        for outline in [None, self.outline, LineString(self.points[:2])]:
            (r,) = body_bridges(self.points, self.neighbors, outline, True)
            r["form"] = "齐横"
            grade({"甲-1": [r]}, set())
            self.assertEqual(r["smooth"], [None, None])
            if outline != self.outline:
                self.assertEqual(r["right"]["state"], "外缘未确认")

    def test_one_corner_can_fail_even_with_two_straight_flanks(self):
        (r,) = body_bridges(self.points, self.neighbors, self.outline, True)
        r["form"] = "齐横"
        records = {f"{chr(0x5000 + i)}-1": [deepcopy(r)] for i in range(20)}
        pts = [[0, 0], [30, 0], [60, 0], [100, 4]]
        (candidate,) = body_bridges(pts, self.neighbors, LineString(pts), True)
        candidate["form"] = "齐横"
        records["甲-1"] = [candidate]
        records["甲-2"] = [deepcopy(candidate)]
        grade(records, set())
        self.assertEqual(candidate["limits"]["pairs"], 20)
        self.assertEqual(candidate["smooth"], [True, False])
        self.assertEqual(candidate["right"]["state"], "直线")

    def test_only_rising_upper_rail_has_wider_angle_fence(self):
        (sample,) = body_bridges(self.points, self.neighbors, self.outline, True)
        for form, upper, expected in [
            ("类似提", True, 4.75),
            ("类似提", False, 3.25),
            ("齐横", True, 3.25),
        ]:
            with self.subTest(form=form, upper=upper):
                sample.update(form=form, upper=upper, angles=[0.25, 1.0])
                records = {f"{chr(0x5000 + i)}-1": [deepcopy(sample)] for i in range(20)}
                target = dict(deepcopy(sample), angles=[4.456, 4.76])
                records["甲-1"] = [target]
                grade(records, set())
                self.assertAlmostEqual(target["limits"]["angle"], expected)
                self.assertEqual(target["smooth"], [expected >= 4.456, False])

    def test_endpoint_tangent_uses_quadratic_derivative(self):
        t = np.linspace(0, 1, 25)
        points = np.c_[t, t + t * t]
        np.testing.assert_allclose(tangent(points), [1 / 24, 1 / 24])
