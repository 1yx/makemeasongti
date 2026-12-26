"""The splitting pass must not turn a contact into a crossing."""

import json
import unittest
from pathlib import Path

from shapely.affinity import affine_transform, scale
from shapely.geometry import LineString, Polygon, box
from shapely.ops import split, unary_union

from engine.outlines import parse, shape
from engine.rails import straighten_bands


class StraightenBands(unittest.TestCase):
    def repair(self, bar, *neighbors, name="横"):
        ink = unary_union([bar, *neighbors])
        out = straighten_bands(
            [name, *(["其他"] * len(neighbors))], [bar, *neighbors], ink
        )
        self.assertAlmostEqual(unary_union(out).symmetric_difference(ink).area, 0)
        self.assertTrue(out[0].is_valid)
        return out[0]

    def test_native_slanted_contact(self):
        raw = Path(__file__).parents[1] / "data/font-inputs/4e5e.json"
        ink = shape(parse(json.loads(raw.read_text())["path"]))
        seam = LineString([(292.864, 663.552), (315.392, 693.248)])
        parts = split(ink, seam).geoms
        sweep, bar = sorted(
            [p for p in parts if p.boundary.intersection(seam).length > 0],
            key=lambda p: p.bounds[0],
        )
        fixed = self.repair(bar, sweep)
        self.assertTrue(fixed.equals(bar))
        self.assertEqual(fixed.intersection(sweep).area, 0)
        self.assertTrue(fixed.boundary.covers(seam))

    def test_both_ends_and_axes(self):
        for width, name in [(30, "横"), (60, "竖")]:
            for offset in [12, 24, 45]:
                for sign in [-1, 1]:
                    bar = Polygon([(0, 0), (offset, width), (320, width), (320, 0)])
                    sweep = Polygon(
                        [(0, 0), (offset, width), (0, width + 40), (-60, 0)]
                    )
                    matrix = (
                        [sign, 0, 0, 1, 425, 238]
                        if name == "横"
                        else [0, 1, sign, 0, 238, 425]
                    )
                    bar, sweep = [affine_transform(p, matrix) for p in [bar, sweep]]
                    with self.subTest(name=name, offset=offset, sign=sign):
                        self.assertTrue(self.repair(bar, sweep, name=name).equals(bar))

    def test_through_and_t_contact_in_the_same_stroke(self):
        bar = box(0, 0, 400, 30)
        cross = box(80, -90, 115, 120)
        touch = box(240, 20, 270, 115)
        draft = bar.difference(box(80, 20, 115, 30)).difference(touch)
        fixed = self.repair(draft, cross, touch)
        self.assertTrue(fixed.equals(bar - touch))
        self.assertEqual(fixed.intersection(touch).area, 0)
        self.assertEqual(fixed.intersection(cross).area, 35 * 30)
        self.assertTrue(self.repair(fixed, cross, touch).equals(fixed))
        # Two arms joined outside the local band cannot vouch for each other.
        fold = unary_union([cross, touch, box(80, 100, 270, 120)])
        self.assertTrue(self.repair(draft, fold).equals(fixed))

    def test_vertical_crossing_is_restored(self):
        def vertical(poly):
            return affine_transform(
                scale(poly, xfact=1, yfact=2, origin=(0, 0)), [0, 1, 1, 0, 0, 0]
            )

        stem = vertical(box(0, 0, 400, 30))
        cross = vertical(box(285, -50, 320, 80))
        draft = stem.difference(vertical(box(285, 0, 320, 8)))
        self.assertTrue(self.repair(draft, cross, name="竖").equals(stem))

    def test_two_opposing_contacts_are_not_a_crossing(self):
        bar = box(0, 0, 400, 30)
        a, b = box(110, 10, 150, 85), box(110, -40, 150, 10)
        draft = bar.difference(box(110, 20, 150, 30))
        self.assertTrue(self.repair(draft, a, b).equals(draft))
        # An arm touching the opposite rail without exiting is still terminal.
        self.assertTrue(self.repair(draft, box(110, 0, 150, 90)).equals(draft))

    def test_third_stroke_ending_in_a_crossing(self):
        bar = box(0, 0, 400, 30)
        draft = bar.difference(box(110, 20, 150, 30))
        cross = box(110, -40, 150, 90)
        contact = box(115, 20, 125, 80)
        self.assertTrue(self.repair(draft, cross, contact).equals(bar - contact))

    def test_covered_spur_is_trimmed(self):
        bar = box(0, 0, 400, 30)
        cross = box(110, -40, 150, 90)
        draft = bar.union(box(110, 30, 150, 39))
        self.assertTrue(self.repair(draft, cross).equals(bar))
