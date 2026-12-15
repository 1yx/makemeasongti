import sys
import unittest
from pathlib import Path
from shapely.geometry import box

sys.path.insert(0, str(Path("engine").resolve()))
from components import partitions, direct_slot


class ComponentLayout(unittest.TestCase):
    def test_roof_with_interleaved_bounds(self):
        roof = box(0, 80, 100, 90).union(box(0, 65, 10, 90))
        lower = box(25, 35, 80, 75).union(box(5, 0, 90, 10))
        ink = roof.union(lower)
        pairs = list(partitions(ink, "⿱"))
        self.assertTrue(any(a.equals(roof) and b.equals(lower) for a, b in pairs))

    def test_horizontal_order_and_hole(self):
        left = box(10, 20, 80, 100).difference(box(20, 30, 70, 90))
        right = box(100, 35, 150, 95)
        a, b = list(partitions(right.union(left), "⿰"))[0]
        self.assertTrue(a.equals(left) and b.equals(right))

    def test_no_detached_operand(self):
        self.assertFalse(list(partitions(box(1, 2, 3, 4), "⿱")))
        ink = box(10, 0, 20, 100).union(box(40, 0, 60, 100))
        self.assertFalse(list(partitions(ink, "⿱")))
        self.assertFalse(list(partitions(ink, "⿵")))

    def test_direct_operand(self):
        models = {
            k: dict(glyph=dict(operator=op, operandList=list(ops)))
            for k, op, ops in [
                ("军", "⿱", "冖车"),
                ("陀", "⿰", "阝它"),
                ("字", "⿱", "宀子"),
            ]
        }
        self.assertTrue(direct_slot(models, "军", 0, "⿱", 0, "冖", 2, 6))
        self.assertFalse(direct_slot(models, "陀", 3, "⿱", 0, "冖", 2, 7))
        self.assertFalse(direct_slot(models, "字", 1, "⿱", 0, "冖", 2, 6))
