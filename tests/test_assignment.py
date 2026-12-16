import sys
import unittest
from pathlib import Path
from shapely.geometry import box
from shapely.ops import unary_union

sys.path.insert(0, str(Path("engine").resolve()))
from assignment import isolated_swaps
from shape_guard import encode, model, inspect_shapes


class IsolatedAssignment(unittest.TestCase):
    bar = box(0, 0, 800, 16)
    dot = box(500, 125, 600, 240)
    stem = box(300, 16, 350, 400)

    def swaps(self, ps, names):
        banks = model(
            {
                name: [("甲", i, *encode(p)) for i in range(21)]
                for name, p in [("横", self.bar), ("点", self.dot), ("竖", self.stem)]
            }
        )
        checks = inspect_shapes(names, ps, banks, "乙")
        return [
            (i, j)
            for i, j, _ in isolated_swaps(
                names, ps, unary_union(ps), checks, banks, "乙"
            )
        ]

    def test_reciprocal_and_already_correct(self):
        self.assertEqual(
            self.swaps([self.stem, self.dot, self.bar], "竖横点"), [(1, 2)]
        )
        self.assertFalse(self.swaps([self.stem, self.bar, self.dot], "竖横点"))

    def test_ambiguous_or_one_sided(self):
        self.assertFalse(
            self.swaps([self.dot, box(0, 125, 100, 240), self.bar], "横横点")
        )
        self.assertFalse(self.swaps([self.dot, self.dot], "横点"))

    def test_both_attached(self):
        self.assertFalse(
            self.swaps(
                [self.stem, box(350, 125, 450, 240), self.bar, box(1050, 0, 1100, 365)],
                "竖横点竖",
            )
        )
