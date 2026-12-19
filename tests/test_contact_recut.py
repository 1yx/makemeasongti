import sys
import unittest
from pathlib import Path

from shapely.geometry import Polygon, box

sys.path.insert(0, str(Path("engine").resolve()))
from contact_recut import crossing, proposals, terminal_contacts
from ownership import band


class ContactRecut(unittest.TestCase):
    def test_bar_arm_returns_to_true_crossing(self):
        stem = box(100, 0, 160, 400)
        arm = box(0, 200, 100, 230)
        right = box(160, 200, 300, 230)
        a, b = crossing(stem.union(arm), right, band)
        self.assertTrue(a.equals(stem))
        self.assertTrue(b.equals(box(0, 200, 300, 230)))
        self.assertTrue(a.intersection(b).equals(box(100, 200, 160, 230)))
        self.assertIsNone(crossing(stem, right, band))
        self.assertIsNone(crossing(box(100, 0, 160, 230).union(arm), right, band))

    def test_notch_only_at_full_crossing(self):
        full = box(100, 0, 160, 400)
        stem = full.difference(Polygon([(160, 230), (157, 225), (160, 225)]))
        bar = box(0, 200, 300, 230)

        def fixes(other):
            return list(proposals(["竖", "横"], [stem, other], {0}, band))

        ((_, (new, _)),) = fixes(bar)
        self.assertTrue(new.equals(full))
        self.assertFalse(fixes(box(0, 200, 160, 230)))
        self.assertFalse(fixes(box(0, 100, 300, 130)))

    def test_rejoin_flat_arm_and_falling_stroke(self):
        bar = box(0, 200, 300, 230)
        pie = Polygon([(120, 200), (160, 200), (160, 180), (60, 15), (40, 10)])
        spur = Polygon([(120, 200), (160, 200), (160, 190)])
        parts = [bar.union(spur), box(160, 30, 210, 400), pie.difference(spur)]
        names = ["竖折折钩", "竖", "撇"]
        ((_, (a, b)),) = terminal_contacts(names, parts, {0}, band)
        self.assertTrue(a.equals(bar))
        self.assertTrue(b.equals(pie))
        self.assertFalse(list(terminal_contacts(names, [a, parts[1], b], {0}, band)))
        self.assertFalse(list(terminal_contacts(names, parts, set(), band)))
