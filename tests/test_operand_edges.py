import unittest

from shapely.geometry import Polygon, box

from songti.cut.retrieval.operand_edges import stacked_bars, water_contact


class OperandEdges(unittest.TestCase):
    def test_three_arms_and_base(self):
        bars = [box(60, y, 240, y + 30) for y in (300, 230, 160)]
        stem = Polygon([(0, 90), (60, 90), (60, 330), (0, 355)])
        base = box(-70, 60, 300, 90)
        fold = Polygon([(60, 60), (130, 60), (20, -30), (0, -20)])
        parts = [bars[0], stem, *bars[1:], base, fold]
        got = stacked_bars(parts)
        self.assertTrue(all(a.equals(b) for a, b in zip(got, parts)))
        self.assertIsNone(stacked_bars(parts[:-1]))

    def test_short_neck(self):
        body = Polygon([(0, 0), (50, 0), (60, 198), (60, 200)])
        tip = Polygon([(60, 198), (60, 200), (125, 130), (120, 100)])
        dot = Polygon([(120, 100), (125, 130), (160, 0)])
        result = list(water_contact(body.union(tip), dot))
        self.assertEqual(len(result), 1)
        a, b = result[0]
        self.assertTrue(a.equals(body))
        self.assertTrue(b.equals(dot.union(tip)))
        self.assertFalse(list(water_contact(a, b)))
        self.assertFalse(list(water_contact(body.union(tip), box(200, 0, 300, 50))))
