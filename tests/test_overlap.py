import sys
import unittest
from pathlib import Path

from shapely.affinity import rotate
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path("engine").resolve()))
from ownership import inspect


class WholeCrossings(unittest.TestCase):
    bar = box(0, 200, 500, 230)
    stem = box(200, 0, 260, 500)
    chip = Polygon([(200, 200), (230, 215), (200, 230)])

    def verify(self, names, before, expected):
        self.assertTrue(inspect(names, before)[1])
        after, hits = inspect(names, before, True)
        self.assertTrue(hits)
        for p, q in zip(after, expected):
            self.assertLess(p.symmetric_difference(q).area, 0.01)
        self.assertLess(
            unary_union(before).symmetric_difference(unary_union(after)).area, 0.01
        )
        self.assertFalse(inspect(names, after)[1])

    def test_inward_notch(self):
        self.verify(
            ["横", "竖钩"],
            [self.bar, self.stem.difference(self.chip)],
            [self.bar, self.stem],
        )

    def test_oblique_and_disconnected(self):
        # Rotate both limbs together to exercise a non-axis-aligned crossing.
        def turn(p):
            return rotate(p, 32, origin=(0, 0))

        a = turn(self.bar)
        b = turn(self.stem)
        self.verify(["横折折撇", "捺"], [a.difference(b), b], [a, b])

    def test_third_owner_defers(self):
        source = [self.bar, self.stem.difference(self.chip), box(210, 160, 245, 270)]
        names = ["横", "竖钩", "点"]
        self.assertEqual(inspect(names, source)[1][0]["rule"], "交叉区存在多重归属")
        self.assertEqual(inspect(names, source, True)[0], source)

    def test_terminal_contact(self):
        p = Polygon([(20, 0), (65, 0), (200, 135), (200, 230), (150, 200)])
        self.verify(
            ["横", "竖钩", "撇"],
            [self.bar, self.stem, p],
            [self.bar, self.stem, p.difference(self.bar)],
        )

    def test_uncovered_gap_and_end_contact(self):
        for g in (self.bar.difference(self.chip), box(0, 200, 215, 230)):
            source = [g, self.stem.difference(self.chip)]
            self.assertFalse(inspect(["横", "竖钩"], source)[1])

    def test_rising_crossbar_and_covered_spur(self):
        # The crossbar has a small notch at the top of the spur. Neither
        # stroke is axis aligned, and the spur is less than 1% of its stem.
        bar = Polygon([(0, 200), (504, 263), (504, 294), (0, 231)])
        stem = Polygon(
            [
                (240, 0),
                (300, 0),
                (264, 233),
                (256, 263),
                (96, 1000),
                (32, 1000),
                (192, 255),
                (200, 225),
            ]
        )
        spur = Polygon([(256, 263), (280, 265), (264, 233)])
        notch = Polygon([(192, 255), (256, 263), (256.25, 262.0625)])
        self.verify(
            ["横", "斜钩"], [bar.difference(notch), stem.union(spur)], [bar, stem]
        )

    def test_exposed_spur_is_not_trimmed(self):
        spur = Polygon([(260, 200), (295, 240), (260, 230)])
        source = [self.bar, self.stem.union(spur)]
        after, hits = inspect(["横", "斜钩"], source, True)
        self.assertFalse(hits)
        self.assertEqual(after, source)

    def test_tiny_tip_above_bar_needs_matching_tail(self):
        bar = box(0, 300, 500, 330)
        tip = Polygon([(200, 330), (209, 333), (210, 330)])
        tail = Polygon([(198, 300), (219, 300), (320, 0), (275, 0)])
        cap = Polygon([(198, 300), (200, 330), (209, 333), (210, 330), (219, 300)])
        source = [bar.union(tip), tail]
        self.verify(["横", "捺"], source, [bar, tail.union(cap)])
        self.assertFalse(inspect(["横", "点"], source)[1])
