"""Synthetic centerlines in the same font coordinates as the released point arrays."""

import unittest
from copy import deepcopy
from itertools import pairwise
from math import comb, inf, nan

from shapely.geometry import LineString

from songti.centerline import fit_centerline
from songti.paths import commands


def segments(path):
    """Read the emitted controls without relying on any fit internals."""
    cursor = None
    for command, values in commands(path):
        coords = list(map(float, values))
        controls = [complex(x, y) for x, y in zip(coords[::2], coords[1::2], strict=True)]
        if command == "M" and cursor is None:
            cursor = controls[0]
            continue
        if command not in {"L", "Q", "C"}:
            raise AssertionError("Expected a single open path")
        yield [cursor, *controls]
        cursor = controls[-1]


def samples(path):
    """Sample the Bernstein polynomials independently, including each join."""
    result = []
    for controls in segments(path):
        degree = len(controls) - 1
        if not result:
            result.append(controls[0])
        for step in range(1, 129):
            t = step / 128
            result.append(
                sum(
                    comb(degree, k) * (1 - t) ** (degree - k) * t**k * point
                    for k, point in enumerate(controls)
                )
            )
    return [(p.real, p.imag) for p in result]


class CenterlineTests(unittest.TestCase):
    def test_straight_body_keeps_fractional_endpoints_and_direction(self):
        points = [[14.123456789, 4], [6, 4], [6, 4], [5, 4], [-4.03125, 4]]
        original = deepcopy(points)
        self.assertEqual(fit_centerline(points), "M 14.123456789 4 L -4.03125 4")
        self.assertEqual(fit_centerline(points[::-1]), "M -4.03125 4 L 14.123456789 4")
        self.assertEqual(points, original)

    def test_sharp_turns_and_short_hooks_survive_even_a_loose_tolerance(self):
        path = fit_centerline([[0, 5], [16, 5], [44, 5], [44, -6], [43.75, -6]], tolerance=8)
        self.assertEqual(path, "M 0 5 L 44 5 L 44 -6 L 43.75 -6")

    def test_collinear_reversal_is_not_discarded(self):
        self.assertEqual(fit_centerline([(0, 0), (10, 0), (9, 0)]), "M 0 0 L 10 0 L 9 0")

    def test_shallow_arc_fits_a_single_quadratic(self):
        points = [[0, 0], [30, 6], [60, 8], [90, 6], [120, 0]]
        path = fit_centerline(points)
        self.assertEqual([op for op, _ in commands(path)], ["M", "Q"])
        self.assertLessEqual(LineString(points).hausdorff_distance(LineString(samples(path))), 0.9)

    def test_horizontal_and_vertical_legs_share_tangents_with_the_bend(self):
        points = [[0, 0], [20, 0], [40, 0], [44, 1], [48, 3], [50, 7], [50, 45], [50, 85]]
        path = fit_centerline(points)
        parts = list(segments(path))
        self.assertEqual(parts[0], [0j, 40 + 0j])
        self.assertEqual(parts[-1], [50 + 7j, 50 + 85j])
        for left, right in pairwise(parts):
            ratio = (left[-1] - left[-2]) / (right[1] - right[0])
            self.assertGreater(ratio.real, 0)
            self.assertLess(abs(ratio.imag / ratio.real), 0.005)

    def test_curvature_changes_preserve_the_continuous_track_in_both_directions(self):
        points = [(0, 0), (20, 3), (40, 4), (60, 0), (80, -4), (100, -3), (120, 0)]
        self.assertIn(" C ", fit_centerline(points))
        for line in (points, points[::-1]):
            for tolerance in (0.9, 0.2, 0.01):
                with self.subTest(tolerance=tolerance, start=line[0]):
                    path = fit_centerline(line, tolerance=tolerance)
                    curve = samples(path)
                    self.assertEqual((curve[0], curve[-1]), (line[0], line[-1]))
                    self.assertLessEqual(
                        LineString(line).hausdorff_distance(LineString(curve)), tolerance
                    )
                    sign = 1 if line[0][0] < line[-1][0] else -1
                    self.assertTrue(all((b[0] - a[0]) * sign > 0 for a, b in pairwise(curve)))

    def test_monotone_axes_do_not_gain_new_extrema_between_samples(self):
        points = [[0, 0], [2, 0], [4, 0], [5, 0.5], [6, 1.2], [6.25, 2], [6.25, 10]]
        curve = samples(fit_centerline(points))
        for a, b in pairwise(curve):
            self.assertLessEqual(a[0], b[0])
            self.assertLessEqual(a[1], b[1])

    def test_invalid_coordinates_and_degenerate_strokes_are_rejected(self):
        for line in (
            [],
            [[1, 0]],
            [[0, 0], [0, 0]],
            [[0, 0], [2]],
            [[0, 0], [True, 3]],
            [[0, 0], [nan, 1]],
            [[-inf, 1], [2, 3]],
        ):
            with self.subTest(line=line), self.assertRaises(ValueError):
                fit_centerline(line)
        for tolerance in (0, -0.2, nan, inf, True):
            with self.subTest(tolerance=tolerance), self.assertRaises(ValueError):
                fit_centerline([(1, 0), (2, 0)], tolerance=tolerance)
