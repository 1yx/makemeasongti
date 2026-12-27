import unittest

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from songti.cut.joins.wood_seam import stem_seam


class StemSeam(unittest.TestCase):
    def setUp(self):
        self.bar = box(0, 300, 400, 330)
        self.stem = box(180, 0, 240, 500)
        self.wedge = Polygon([(180, 120), (165, 300), (180, 300)])
        self.fall = Polygon([(180, 120), (165, 300), (125, 160), (20, 20), (30, 10)])
        self.rails = [((180, 0), (180, 120)), ((180, 329), (180, 500))]

    def apply(self, stem, fall, rails, bar=None):
        return stem_seam(
            self.bar if bar is None else bar, stem, fall, (300, 330), (180, 240), rails
        )

    def test_return_wedge_and_keep_crossing(self):
        original = self.stem.union(self.wedge)
        a, b = self.apply(original, self.fall, self.rails)
        self.assertTrue(a.equals(self.stem))
        self.assertTrue(b.equals(self.fall.union(self.wedge)))
        self.assertTrue(unary_union([a, b]).equals(original.union(self.fall)))
        self.assertEqual(a.intersection(b).area, 0)
        self.assertTrue(a.intersection(self.bar).equals(box(180, 300, 240, 330)))
        self.assertIsNone(self.apply(a, b, self.rails))

    def test_require_native_support_and_complete_crossing(self):
        p = self.stem.union(self.wedge)
        self.assertIsNone(self.apply(p, self.fall, self.rails[:1]))
        self.assertIsNone(self.apply(p, self.fall, self.rails[1:]))
        self.assertIsNone(self.apply(p, self.fall, self.rails, box(0, 300, 180, 330)))
        self.assertIsNone(self.apply(p, self.fall.union(self.wedge), self.rails))

    def test_long_contact_needs_a_crossing_and_continuous_stem(self):
        from songti.cut.features.pie_rules import continuous_stem

        seam = [(159, 300), (180, 300), (180, 120)]
        self.assertTrue(continuous_stem(*seam, [self.bar, self.stem]))
        self.assertFalse(continuous_stem(*seam, [self.bar]))
        self.assertFalse(continuous_stem(*seam, [self.stem]))
        self.assertFalse(continuous_stem(*seam, [self.bar, box(180, 120, 240, 300)]))
        self.assertFalse(continuous_stem(*seam, [box(0, 300, 180, 330), self.stem]))

    def test_partial_patch_leaves_no_step_on_long_contact(self):
        clean = self.fall.union(self.wedge)
        step = Polygon([(180, 120), (184, 252), (180, 252)])
        flawed = clean.union(step)
        stem, fall = self.apply(self.stem, flawed, self.rails)
        self.assertTrue(stem.equals(self.stem))
        self.assertTrue(fall.equals(clean))
        self.assertTrue(stem.union(fall).equals(self.stem.union(flawed)))
        self.assertEqual(stem.intersection(fall).area, 0)
        self.assertIsNone(self.apply(stem, fall, self.rails))
        self.assertIsNone(self.apply(stem, flawed, self.rails[:1]))
        crossing = clean.union(box(170, 150, 280, 200))
        self.assertIsNone(self.apply(stem, crossing, self.rails))
