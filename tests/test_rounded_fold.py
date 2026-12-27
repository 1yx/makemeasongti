import unittest

import numpy as np
from shapely.geometry import Polygon, box

from songti.cut.features.contour_model import contour_form, fit, register, score
from songti.cut.features.segment_checks import check
from songti.cut.regions.native_evidence import native_fold_foot


class RoundedFoldTests(unittest.TestCase):
    vec = ["类似横折", "无", "有", "无", "无"]
    # Start halfway round the terminal arc to exercise closed-path wrapping.
    poly = Polygon(
        [
            (533, 286),
            (516, 281),
            (495, 279),
            (486, 279),
            (486, 710),
            (100, 710),
            (100, 740),
            (480, 740),
            (516, 780),
            (590, 720),
            (550, 705),
            (550, 300),
            (547, 294),
        ]
    )

    def test_same_registration_as_vertical_fold(self):
        a = register(self.poly, self.vec[0], self.vec, "横折钩")
        b = register(self.poly, "横垂折", ["横垂折", *self.vec[1:]], "横折")
        np.testing.assert_allclose(a[0], b[0])
        np.testing.assert_allclose(a[1], b[1])
        model = fit([a, a], self.vec[0])
        self.assertEqual(score(model, a, self.vec[0]), score(model, b, "横垂折"))
        self.assertEqual(contour_form("横撇", "类似横折"), "类似横折")

    def test_two_arms_without_a_hook(self):
        line = [[100, 725], [518, 725], [518, 290]]
        evidence, errors = check(["横折钩"], [self.vec], [self.poly], [line], [True])
        self.assertFalse(errors)
        self.assertEqual(evidence[0]["compound"]["segments"], 2)

    def test_original_arc_required(self):
        self.assertTrue(native_fold_foot(self.poly, self.poly))
        self.assertFalse(native_fold_foot(self.poly, self.poly.union(box(430, 245, 550, 340))))
        flat = self.poly.intersection(box(0, 320, 640, 880))
        self.assertFalse(native_fold_foot(flat, flat))
