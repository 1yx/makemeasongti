import sys
import unittest
from pathlib import Path

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

# ownership.py 用裸导入找同目录模块，和其他测试一样把 engine/ 放进 sys.path。
sys.path.insert(0, str(Path("engine").resolve()))
from ownership import inspect


class RailContacts(unittest.TestCase):
    def repair(self, names, parts):
        original = unary_union(parts)
        changed, log = inspect(names, parts, apply=True)
        self.assertTrue(log)
        self.assertLess(original.symmetric_difference(unary_union(changed)).area, 0.001)
        self.assertFalse(inspect(names, changed)[1])
        return changed

    def test_flat_pie_under_bar_preserves_crossing(self):
        bar = box(0, 300, 500, 330).union(Polygon([(160, 300), (200, 290), (200, 300)]))
        stem = box(200, 80, 260, 450)
        fall = Polygon([(160, 300), (200, 290), (200, 240), (20, 80), (10, 95)])
        a, b, c = self.repair(["横", "竖", "撇"], [bar, stem, fall])
        self.assertTrue(a.equals(box(0, 300, 500, 330)))
        self.assertEqual(a.intersection(b).area, 1800)
        self.assertEqual(a.intersection(c).bounds, (160, 300, 200, 300))

    def test_touching_horizontal_tips_share_only_one_line(self):
        a = Polygon(
            [(47, 621), (311, 621), (354, 679), (422, 616), (396, 590), (55, 590)]
        )
        b = Polygon(
            [
                (412, 616),
                (886, 616),
                (925, 672),
                (998, 603),
                (975, 587),
                (397, 587),
                (396, 590),
                (412, 606),
            ]
        )
        self.assertGreater(a.intersection(b).area, 1)
        left, right = self.repair(["横", "横"], [a, b])
        self.assertEqual(left.intersection(right).area, 0)
        self.assertEqual(left.intersection(right).bounds, (396, 590, 422, 616))

    def test_stem_owns_its_straight_shoulder(self):
        pie = Polygon([(153, 338), (210, 421), (290, 540), (205, 555), (40, 220)])
        stem = Polygon([(210, 421), (214, 383), (214, -50), (153, -72), (153, 338)])
        bar = Polygon([(210, 421), (226, 414), (500, 414), (560, 383), (214, 383)])
        _, vertical, horizontal = self.repair(["撇", "竖", "横"], [pie, stem, bar])
        self.assertEqual(vertical.bounds[2], 226)
        self.assertEqual(horizontal.bounds[3], 414)

    def test_stem_foot_returns_serif_to_pie(self):
        bar = box(40, 721, 950, 752)
        # The two caps initially meet along a misplaced bridge.
        stem = Polygon(
            [
                (322, 721),
                (334, 727),
                (332, 746),
                (322, 752),
                (322, 860),
                (422, 850),
                (385, 823),
                (385, 648),
                (343, 632),
                (372, 618),
                (352, 604),
                (331, 603),
                (329, 609),
                (336, 660),
            ]
        )
        pie = Polygon(
            [
                (200, 440),
                (48, 343),
                (229, 573),
                (274, 662),
                (322, 641),
                (322, 721),
                (336, 660),
                (340, 664),
                (343, 632),
                (329, 609),
                (331, 603),
            ]
        )
        a, b, c = self.repair(["横", "竖", "撇"], [bar, stem, pie])
        self.assertEqual(a.intersection(b).area, 63 * 31)
        self.assertEqual(b.intersection(c).area, 0)
        self.assertEqual(c.bounds[2:], (372, 662))
