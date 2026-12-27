import unittest

from shapely.geometry import Polygon, box

from songti.cut.features.pie_rules import edges
from songti.cut.joins.fold_contacts import double_crossing, notch_repairs


class FoldContactTests(unittest.TestCase):
    def test_two_complete_crossings_around_counter(self):
        fall = Polygon([(120, 420), (180, 420), (80, 120), (440, 120), (440, 90), (10, 90)])
        hook = Polygon([(0, 300), (340, 300), (340, 0), (280, 0), (280, 270), (0, 270)])
        # Read the actual exterior, regardless of the original assignment.
        combined = fall.union(hook)
        a, b = double_crossing(fall, hook)
        self.assertTrue(a.union(b).equals(combined))
        self.assertEqual(len(a.intersection(b).geoms), 2)
        self.assertTrue(b.equals(hook))
        self.assertIsNone(double_crossing(fall, box(0, 0, 30, 30)))

    def test_crossing_requires_ink_on_both_sides(self):
        stem = box(0, 0, 60, 300)
        notch = Polygon([(0, 100), (30, 115), (0, 130)])
        cut = stem.difference(notch)
        bar = box(-90, 100, 120, 130)
        ((a, b),) = notch_repairs(cut, bar, True)
        self.assertTrue(a.equals(stem))
        self.assertTrue(b.equals(bar))
        self.assertFalse(list(notch_repairs(cut, box(-40, 100, 30, 130), True)))

    def test_stem_contact_leaves_no_duplicate_ink(self):
        stem = box(50, 0, 110, 200)
        bar = box(0, 200, 180, 230)
        tip = Polygon([(50, 200), (80, 210), (110, 200)])
        ((a, b),) = notch_repairs(bar.difference(tip), stem.union(tip), False)
        self.assertTrue(a.equals(bar))
        self.assertTrue(b.equals(stem))
        self.assertEqual(a.intersection(b).area, 0)

    def test_sloped_end_needs_a_matching_neighbour(self):
        pie = Polygon([(90, 210), (175, 165), (135, 150), (0, 0), (1.1, 36)])
        with self.assertRaisesRegex(ValueError, "missing end face"):
            edges(pie, [box(-30, 0, 0, 36)])
        edges(pie, [Polygon([(0, 0), (1.1, 36), (-30, 36), (-30, 0)])])

    def test_hook_spur_and_fold_notch_restore_both_arms(self):
        from songti.cut.joins.fold_contacts import folded_crossing

        hook = Polygon([(110, 0), (170, 0), (190, 200), (130, 200)])
        bar = box(20, 80, 260, 110)
        notch = Polygon([(121, 110), (151, 95), (181, 110)])
        spur = Polygon([(181, 110), (195, 110), (180, 100)])
        cut = bar.difference(notch).difference(spur)
        spiked = hook.union(spur)
        a, b = folded_crossing(cut, spiked, (80, 110))
        self.assertTrue(a.equals(bar))
        self.assertTrue(b.equals(hook))
        self.assertTrue(a.union(b).equals(cut.union(spiked)))
        self.assertAlmostEqual(a.intersection(b).area, 1800)
        self.assertIsNone(folded_crossing(a, b, (80, 110)))
        self.assertIsNone(folded_crossing(cut, hook, (80, 110)))
        self.assertIsNone(folded_crossing(bar, box(118, 80, 178, 200), (80, 110)))
