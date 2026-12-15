import sys
import unittest
from pathlib import Path

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path("engine").resolve()))
from frame import detached_frame
from ownership import inspect


class Recut(unittest.TestCase):
    def test_disconnected_bars(self):
        top = box(260, 600, 500, 630)
        stem = box(200, 330, 260, 800)
        lower = box(200, 0, 260, 300)
        left = box(0, 300, 260, 330)
        right = box(260, 300, 530, 330)
        source = [stem.union(box(200, 300, 260, 330)), top.union(right), left, lower]
        self.check_repair(
            ["竖", "横", "横", "竖"], source, [stem, top, left.union(right), lower]
        )

    def test_crossing(self):
        stem = box(200, 0, 260, 600)
        left = box(0, 300, 200, 330)
        right = box(260, 300, 430, 330)
        self.check_repair(
            ["横", "竖"], [left, stem.union(right)], [box(0, 300, 430, 330), stem]
        )
        self.assertFalse(
            inspect(["横", "竖"], [left, stem.union(box(260, 315, 430, 345))])[1]
        )

    def check_repair(self, names, source, expected):
        actual, hits = inspect(names, source, apply=True)
        self.assertTrue(hits)
        self.assertTrue(unary_union(actual).equals(unary_union(source)))
        for a, b in zip(actual, expected):
            self.assertTrue(a.equals(b))
        self.assertFalse(inspect(names, actual)[1])

    def test_frame(self):
        left = box(0, 0, 60, 300)
        turn = box(60, 270, 300, 300).union(box(240, 0, 300, 270))
        bottom = box(60, 35, 240, 65)
        ring = unary_union([left, turn, bottom])
        self.assertIsNone(detached_frame(ring))
        other = box(500, 0, 560, 550)
        strokes, p, rest = detached_frame(ring.union(other))
        self.assertTrue(rest.equals(other))
        self.assertTrue(p.equals(ring))
        for a, b in zip(strokes, [left, turn, bottom]):
            self.assertTrue(a.equals(b))

    def test_falling_stroke_shares_only_the_crossing(self):
        bar = box(0, 300, 600, 330)
        stem = box(200, 40, 260, 680)
        tab = box(125, 300, 200, 330)
        self.check_repair(["撇", "横"], [stem.union(tab), bar], [stem, bar])
        # A tiny uncovered piece of the tab means removing it would eat ink.
        self.assertFalse(
            inspect(["撇", "横"], [stem.union(tab), box(0, 300.5, 600, 330)])[1]
        )

    def test_detached_top_of_hook(self):
        stem = box(170, 530, 235, 850)
        other = box(520, 530, 585, 850)
        bar = box(80, 440, 650, 470)
        hook = box(580, 0, 650, 440)
        self.check_repair(
            ["竖", "竖", "横折弯钩"],
            [stem.union(bar), other, hook],
            [stem, other, hook.union(bar)],
        )

    def test_bar_at_falling_edge(self):
        top, bottom = (215, 330), (200, 300)
        body = Polygon([(0, 0), (50, 0), bottom, top, (350, 600), (280, 600)])
        bar = Polygon([bottom, top, (520, 330), (520, 300)])
        spur = Polygon([bottom, top, (260, 300)])
        wrong = [body.union(spur), bar.difference(spur).union(box(235, 300, 350, 330))]
        names = ["撇", "横"]
        self.assertEqual(inspect(names, wrong)[1][0]["strokes"], [1, 2])
        self.check_repair(names, wrong, [body, bar])
        # A kink already present on the exterior is not a smooth continuation.
        kinked = Polygon([(0, 0), (50, 0), bottom, top, (220, 600), (160, 600)])
        self.assertFalse(inspect(names, [kinked.union(spur), wrong[1]])[1])
