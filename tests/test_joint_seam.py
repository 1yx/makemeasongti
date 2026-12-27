import unittest

from shapely.geometry import Polygon, box

from songti.cut.joins.joint_seam import candidates, frame_bridge


class JointTests(unittest.TestCase):
    def test_frame_returns_serif_without_changing_ink(self):
        stem = Polygon([(0, 0), (0, 380), (20, 394), (40, 369), (60, 344), (60, 0)])
        fold = Polygon(
            [(20, 394), (65, 374), (310, 374), (310, 0), (250, 0), (250, 344), (60, 344)]
        )
        seam = frame_bridge(stem, fold)
        self.assertEqual(list(seam.coords), [(65, 374), (60, 344)])
        ((a, b, _),) = candidates(stem, fold, seam)
        self.assertTrue(a.union(b).equals(stem.union(fold)))
        self.assertEqual(a.intersection(b).area, 0)
        self.assertIsNone(frame_bridge(a, b))
        self.assertTrue(a.covers(Polygon([(20, 394), (65, 374), (60, 344)])))

    def test_crossing_and_detached_strokes_untouched(self):
        bar = box(0, 100, 400, 130)
        for stem in (box(200, 0, 260, 480), box(410, 0, 470, 480)):
            self.assertFalse(list(candidates(stem, bar)))
            self.assertIsNone(frame_bridge(stem, bar))

    def test_return_tip_at_short_contact(self):
        falling = Polygon(
            [(0, 0), (20, -20), (120, 54), (180, 30), (128, 60), (220, 200), (160, 210)]
        )
        adjacent = Polygon([(120, 54), (180, 30), (180, -180), (120, -180)])
        fixes = list(candidates(falling, adjacent))
        self.assertTrue(fixes)
        for left, right, line in fixes:
            self.assertEqual(left.intersection(right).area, 0)
            self.assertTrue(left.union(right).equals(falling.union(adjacent)))

    def test_falling_bevel_requires_shared_edge(self):
        from songti.cut.features.pie_rules import measure

        p = Polygon(
            [
                (333, 319),
                (428, 310),
                (426, 304),
                (419, 294),
                (408, 288),
                (394, 285),
                (394, 206),
                (390, 165),
                (381, 125),
                (366, 90),
                (338, 42),
                (305, 15),
                (260, -12),
                (195, -43),
                (94, -83),
                (85, -68),
                (175, -30),
                (235, 9),
                (282, 57),
                (311, 105),
                (326, 160),
                (329, 208),
                (329, 315),
            ]
        )
        other = Polygon([(329, 315), (333, 319), (309, 351), (298, 328)])
        vec = ["长撇", "有", "无", "无", "无"]
        original = measure(p, vec)
        self.assertEqual(original, measure(p, vec, [box(50, 10, 60, 20)]))
        joined = measure(p, vec, [other])
        self.assertLess(joined["features"]["左缘转角"], original["features"]["左缘转角"])
        self.assertEqual(original["path"], joined["path"])
