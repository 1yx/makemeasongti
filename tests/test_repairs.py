import unittest

from shapely.geometry import Polygon

from songti.cut.joins.intersecting_stems import restore
from songti.geometry import parse, shape
from songti.repair.retrace import trim_return
from songti.repair.rules import propose


class GeometryEdits(unittest.TestCase):
    def test_collinear_returns_preserve_ink_without_rounding_other_vertices(self):
        path = "M 10 10 L 115 10 L 90 10 L 90 60 L 10.5 60 Z"
        out, removed = trim_return(path)
        self.assertEqual(removed, 1)
        self.assertTrue(shape(parse(path)).equals(shape(parse(out))))
        self.assertIn("10.5 60", out)
        self.assertEqual(trim_return(out), (out, 0))
        for literal in (
            path.replace("90 10", "90 10.1"),
            path.replace("L 90 10", "Q 110 10 90 10"),
        ):
            self.assertEqual(trim_return(literal), (literal, 0))

    def test_retrace_is_independent_of_glyph_identity_and_old_verdict(self):
        path = "M 10 10 L 115 10 L 90 10 L 90 60 L 10 60 Z"
        lines = [[[15, 35], [85, 35]]]
        first = dict(char="甲", strokes=[path], medians=lines)
        second = dict(first, char="乙", approved=True)
        a, log = propose(first, path, ["retrace"])
        b, comparison = propose(second, path, ["retrace"])
        self.assertEqual(a, dict(b, char="甲"))
        self.assertEqual(log, comparison)
        self.assertTrue(log)
        self.assertNotIn("approved", b)
        self.assertEqual(first["strokes"], [path])

    def test_recover_a_stem_from_a_crossing_without_adding_ink(self):
        diagonal = Polygon(
            [
                (0, 0),
                (100, 100),
                (100, 132),
                (132, 132),
                (420, 420),
                (466, 422),
                (175, 131),
                (100, 56),
                (30, -14),
            ]
        )
        stem = Polygon([(100, -300), (100, 56), (175, 131), (175, -300)])
        for original in [(diagonal, stem), (stem, diagonal)]:
            moved, log = restore(original)
            self.assertEqual(len(log), 1)
            self.assertAlmostEqual(
                original[0].union(original[1]).symmetric_difference(moved[0].union(moved[1])).area,
                0,
            )
            self.assertGreater(moved[0].intersection(moved[1]).area, 0)
            self.assertEqual(restore(moved)[1], [])
        self.assertEqual(restore([diagonal])[1], [])
