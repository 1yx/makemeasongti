import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon, box

from bench.stroke_summary import visible
from engine.admission import read
from engine.contour_model import pie_fold_frame, register
from engine.covered_spurs import seam_slivers
from engine.outlines import parse, shape
from engine.pie_rules import seated_tail, measure


class LandmarkTests(unittest.TestCase):
    def test_short_bar_width_excludes_peak(self):
        bar = Polygon([(0, 0), (140, 0), (164, 16), (85, 87), (42, 30), (0, 30)])
        body, cuts = visible(bar, [(0, 50), (160, 50)], (True, False), "齐横")
        self.assertLess(body.bounds[0], 42)
        points, widths, _ = register(body, "齐横", ["齐横", "无", "有", "有", "无"], "横", cuts)
        self.assertEqual(widths, [30])
        self.assertGreater(np.ptp(points[:, 1]), 80)

    def test_seated_tip_requires_full_contact(self):
        pie = Polygon([(513, 586), (531, 663), (608, 663), (559, 586)])
        self.assertTrue(seated_tail(pie, [box(500, 556, 600, 586)]))
        self.assertFalse(seated_tail(pie, [box(500, 556, 540, 586)]))
        self.assertFalse(seated_tail(pie, [box(500, 556, 600, 590)]))

    def test_straight_return_and_real_notch(self):
        g = read(Path("data/candidates/gsc1_quad3500/glyphs/壁.json"))
        p = shape(parse(g["strokes"][2]))
        vec = ["长撇", "无", "无", "无", "无"]
        def bend(poly):
            return measure(poly, vec)["features"]["右缘转角"]
        self.assertLess(bend(p), 15)
        self.assertGreater(bend(p.difference(box(155, 620, 200, 632))), 45)

    def test_level_fold_head_independent_of_start_vertex(self):
        p = np.array([(0., 0), (260, 10), (270, 34), (50, 25),
                      (200, 210), (180, 225), (145, 225), (10, 40), (-10, 30)])
        q = pie_fold_frame(p)
        for i in range(len(p)):
            np.testing.assert_allclose(pie_fold_frame(np.roll(p, i, axis=0)),
                                       np.roll(q, i, axis=0))

    def test_reassign_only_a_shared_needle(self):
        stem = Polygon([(0, 0), (50, 0), (50, 100), (78, 108), (50, 101),
                        (50, 240), (0, 240)])
        other = box(50, 60, 110, 150).difference(stem)
        a, b, j = next(seam_slivers([stem, other], 0))
        self.assertEqual(j, 1)
        self.assertTrue(a.union(b).equals(stem.union(other)))
        self.assertEqual(a.intersection(b).area, 0)
        self.assertFalse(list(seam_slivers([stem, box(78, 100, 98, 130)], 0)))

    def test_short_hook_and_shaft_are_measured_separately(self):
        from engine.fold_rules import measure as fold_measure
        hook = Polygon([(783,26),(777,-11),(762,-32),(733,-46),(688,-54),
                        (682,-25),(666,-8),(640,5),(599,12),(599,28),(699,23),
                        (715,27),(719,39),(719,154),(304,154),(316,183),
                        (709,183),(742,223),(827,161),(807,148),(783,141)])
        vec = ["齐横直折", "无", "有", "有", "无"]
        features = fold_measure(hook, vec)["features"]
        self.assertEqual(features["折后弯度"], 0)
        self.assertEqual(features["折后粗细"], 64)
        self.assertGreater(features["钩部回伸"], 140)
        dented = hook.difference(box(760, 92, 790, 98))
        damaged = fold_measure(dented, vec)["features"]
        self.assertGreater(damaged["折后转角"], 20)
