import unittest

from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union

from bench.hook_trials import bar, islands, normalize


class HookStudy(unittest.TestCase):
    def test_rail_height_independent_of_frame(self):
        for w, h in [(100, 100), (300, 150)]:
            p = Polygon(
                [
                    (0, 0),
                    (0, h),
                    (0.1 * w, h),
                    (0.1 * w, 0.6 * h),
                    (w, 0.6 * h),
                    (w, 0),
                    (0.9 * w, 0),
                    (0.9 * w, 0.5 * h),
                    (0.1 * w, 0.5 * h),
                    (0.1 * w, 0),
                ]
            )
            self.assertAlmostEqual(bar(normalize(p)[0]), 0.55)
        self.assertIsNone(bar(normalize(box(0, 0, 10, 30))[0]))

    def test_contact_through_narrow_neck(self):
        # The small cap is barely attached to the tall left stroke.
        a = unary_union([box(0, 0, 20, 120), box(20, 59, 28, 61), box(28, 52, 48, 68)])
        b = box(28, 0, 48, 52)
        l = LineString([(10, 0), (10, 120)])
        m = LineString([(38, 0), (38, 52)])
        for parts, lines, expected in [
            ([a, b], [l, m], (2, 1)),
            ([b, a], [m, l], (1, 2)),
        ]:
            self.assertEqual([x[:2] for x in islands(parts, lines)], [expected])
        self.assertFalse(list(islands([a, box(28, 0, 48, 45)], [l, m])))
        self.assertFalse(
            list(
                islands(
                    [box(0, 0, 20, 120), box(0, 50, 60, 70)],
                    [l, LineString([(0, 60), (60, 60)])],
                )
            )
        )


class WeightStudy(unittest.TestCase):
    def test_weight_limits(self):
        import numpy as np

        from bench.hook_weights import bounded

        np.testing.assert_allclose(bounded([0, 0, 0, 0, 0], 0.7), [0.2] * 5)
        np.testing.assert_allclose(
            bounded([0, 1e5, 2e5, 3e5, 4e5], 0.4), [0.4, 0.4, 0.2, 0, 0]
        )
        np.testing.assert_allclose(bounded([1e6, 0, 1e6], 0.7), [0.15, 0.7, 0.15])
        with self.assertRaises(ValueError):
            bounded([0, 1, 2], 0.3)

    def test_distinct_reference_characters(self):
        import numpy as np

        from bench.hook_weights import fit

        curve = np.array([(0.0, 0.0), (1.0, 0.0), (0.0, 1.0)])
        refs = [(k, 1, curve, 1.0, 0.45) for k in "甲乙乙丙丁戊"]
        _, model = fit(refs, 1.0, 0.45, 0.7)
        self.assertEqual(len(set(model["refs"])), 5)
        with self.assertRaises(ValueError):
            fit(refs[:-1], 1.0, 0.45, 0.7)


class CutHookSelection(unittest.TestCase):
    def setUp(self):
        import numpy as np

        self.poly = box(0, 0, 1, 1)
        self.points = np.asarray(self.poly.exterior.coords)[:-1]

    def ref(self, k, r):
        return k, 1, (self.points, r, None)

    def test_reserve_is_lazy_and_requires_five_independent_characters(self):
        from engine.contour_model import hook_selection

        pool = [self.ref(k, 1) for k in "甲乙丙丁戊"]

        def unavailable():
            self.fail("reserve accessed unnecessarily")

        self.assertIsNone(hook_selection("戊", self.poly, pool, unavailable))
        result = hook_selection("己", self.poly, pool, unavailable)
        self.assertFalse(result[-1]["expanded"])
        self.assertEqual(result[-1]["weights"], [0.2] * 5)

    def test_expansion_cannot_vote_for_target_or_duplicate_character(self):
        from engine.contour_model import hook_selection

        pool = [self.ref(k, 3) for k in "甲乙丙丁"] + [self.ref("戊", 1)]
        for target in ["己", "庚"]:

            def reserve(target=target):
                return [self.ref(k, 1) for k in (target + "甲辛辛")]

            _, _, refs, info = hook_selection(target, self.poly, pool, reserve)
            self.assertTrue(info["expanded"])
            self.assertGreater(info["initial_peak"], 0.9)
            self.assertFalse(info["concentrated"])
            self.assertEqual(len({c for c, _ in refs}), 5)
            self.assertNotIn([target, 1], refs)
            self.assertEqual(refs[:2], [["戊", 1], ["辛", 1]])

    def test_far_reference_does_not_widen_band_when_weight_is_negligible(self):
        import numpy as np

        from engine.contour_model import hook_band

        center = self.points * 350
        _, band, _, _ = hook_band(center, [center, center + 250], [0.99999, 0.00001])
        self.assertTrue(np.all(band == 16))
