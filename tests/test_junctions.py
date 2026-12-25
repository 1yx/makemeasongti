import json
import unittest
from pathlib import Path

from shapely.geometry import Point, Polygon, box
from shapely.ops import unary_union

from engine.seam_review import contact_risks
from engine.spatial_retry import folded_edges, junctions, locked_crossing, solid


class Junctions(unittest.TestCase):
    def test_four_stroke_ink_ownership(self):
        # 饜 8/12/15/16 before joint cut. No glyph identity in the solver.
        case = json.loads(Path(__file__).with_name("junction_case.json").read_text())
        for order, scale in [([0, 1, 2, 3], 1), ([2, 1, 3, 0], 2), ([3, 0, 1, 2], 0.5)]:

            def scaled(path, scale=scale):
                return [(scale * x, scale * y) for x, y in path]

            parts = [Polygon(scaled(case["parts"][i])) for i in order]
            guides = [scaled(case["guides"][i]) for i in order]
            risks = list(contact_risks(parts))
            proposal, log = next(junctions(parts, guides, {1, 2, 3, 4}, risks))
            self.assertEqual(len(log["bridges"]), 3)
            self.assertFalse(list(contact_risks(proposal)))
            self.assertTrue(all(map(solid, proposal)))
            self.assertLess((unary_union(proposal) ^ unary_union(parts)).area, 0.001)
            self.assertAlmostEqual(
                sum(g.area for g in proposal), unary_union(parts).area, places=5
            )
            for pos, owner in [((445, 395), 0), ((628, 394), 2), ((640, 350), 3)]:
                self.assertTrue(
                    proposal[order.index(owner)].contains(Point(*scaled([pos])[0]))
                )

    def test_through_crossings_are_locked(self):
        bar = box(0, 90, 300, 120)
        self.assertTrue(locked_crossing(bar, box(40, 0, 70, 200), [], []))
        fold = unary_union(
            [box(40, 0, 70, 200), box(220, 0, 250, 200), box(40, 170, 250, 200)]
        )
        self.assertTrue(
            locked_crossing(
                bar,
                fold,
                [(0, 105), (300, 105)],
                [(55, 0), (55, 185), (235, 185), (235, 0)],
            )
        )

    def test_small_foldback(self):
        a, b = (
            box(0, 0, 200, 40),
            Polygon([(40, 0), (42, 0), (80, -15), (80, -120), (40, -120)]),
        )
        tip = Polygon([(40, 0), (42, 0), (48, -9)])
        parts = [a | tip, b - tip]
        out, _ = next(folded_edges(parts, list(contact_risks(parts))))
        self.assertTrue(out[0].equals(a))
        self.assertTrue(out[1].equals(b))
