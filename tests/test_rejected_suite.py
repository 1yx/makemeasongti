import sys
import unittest
from pathlib import Path

from shapely.geometry import Polygon, box
from bench.rejected_suite import CASES
from engine.admission import read

sys.path.insert(0, str(Path("engine").resolve()))
from ownership import inspect


class RejectedSuite(unittest.TestCase):
    def test_focus_slots(self):
        catalog = read(Path("data/catalog.json"))["characters"]
        self.assertEqual(len(CASES), 58)
        self.assertEqual(sum(map(len, CASES.values())), 91)
        for k, slots in CASES.items():
            self.assertEqual(slots, sorted(set(slots)))
            self.assertTrue(all(1 <= i <= len(catalog[k]["sequence"]) for i in slots))

    def test_flat_contact_both_sides(self):
        bar = box(0, 0, 300, 30)
        tip = Polygon([(130, 30), (170, 150), (230, 120), (160, 30), (129, 22)])
        stem = box(50, -130, 110, 9)
        names = ["撇", "横", "竖"]
        parts, log = inspect(names, [tip, bar, stem], apply=True)
        self.assertEqual(len([r for r in log if r["rule"] == "横画接触端去重"]), 2)
        for old, new in zip([tip, stem], [parts[0], parts[2]]):
            self.assertEqual(bar.intersection(new).area, 0)
            self.assertTrue(old.union(bar).equals(new.union(bar)))
        self.assertFalse(inspect(names, parts)[1])

    def test_keep_crossing(self):
        bar, stem = box(0, 0, 300, 30), box(110, -130, 170, 100)
        parts, _ = inspect(["横", "竖"], [bar, stem], apply=True)
        self.assertEqual(parts[0].intersection(parts[1]).area, 1800)
