import unittest

from shapely.affinity import rotate
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from songti.cut.joins.ownership import inspect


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
        self.assertLess(unary_union(before).symmetric_difference(unary_union(after)).area, 0.01)
        self.assertFalse(inspect(names, after)[1])

    def test_crossing_changes_width_only_inside_bar(self):
        stepped = self.stem.union(box(198, 230, 262, 500))
        notch = Polygon([(200, 200), (230, 215), (260, 200)])
        tapered = stepped.union(Polygon([(198, 230), (262, 230), (260, 200), (200, 200)]))
        self.verify(["横折钩", "竖"], [self.bar.difference(notch), stepped], [self.bar, tapered])
        self.verify(["横", "竖"], [self.bar, stepped], [self.bar, tapered])

    def test_second_crossing_with_equal_banks_has_no_step(self):
        from songti.cut.features.width_transition import recover

        chipped = self.stem.difference(box(258, 200, 261, 230))
        bar, fixed = recover(self.bar, chipped, [200, 230])
        self.assertTrue(fixed.equals(self.stem))
        self.assertIsNone(recover(bar, fixed, [200, 230]))

    def test_equal_banks_reject_a_waist_or_bulge_even_after_a_valid_taper(self):
        from songti.cut.features.width_transition import evidence, recover

        upper = box(0, 360, 500, 390)
        stem = Polygon(
            [
                (200, 0),
                (260, 0),
                (260, 360),
                (256, 390),
                (256, 500),
                (204, 500),
                (204, 390),
                (200, 360),
            ]
        )
        bars = [upper, self.bar]
        self.assertEqual(len(evidence(stem, bars)), 1)
        self.assertIsNone(recover(self.bar, stem, [200, 230]))
        waist = stem.difference(box(190, 200, 205, 230)).difference(box(256, 200, 270, 230))
        bulge = stem.union(box(199, 200, 261, 230))
        for broken in (waist, bulge):
            self.assertFalse(evidence(broken, bars))
            bar, fixed = recover(self.bar, broken, [200, 230])
            self.assertTrue(fixed.equals(stem))
            self.assertTrue(bar.equals(self.bar))
            self.assertEqual(len(evidence(fixed, bars)), 1)

    def test_overlapping_vertical_ends_split_at_shared_corners(self):
        from songti.cut.features.width_transition import stacked_seam

        upper = Polygon([(100, 500), (160, 500), (160, 210), (140, 200), (100, 205)])
        cap = Polygon(
            [(60, 0), (120, 0), (120, 170), (150, 198), (140, 200), (100, 205), (60, 210)]
        )
        spike = Polygon([(100, 205), (118, 222), (120, 202.5)])
        lower = cap.union(spike)
        top, bottom = stacked_seam(upper, lower)
        self.assertTrue(top.equals(upper))
        self.assertTrue(bottom.equals(cap))
        self.assertIsNone(stacked_seam(top, bottom))
        self.assertIsNone(stacked_seam(self.stem, self.bar))

    def test_straight_seam_can_steal_lower_serif_without_overlap(self):
        # 菠 3/9. Both cuts preserve the union, only one follows the cap.
        a, b, c = (100, 205), (125, 202), (150, 170)
        top = Polygon([a, (100, 440), (165, 440), (165, 219), (157, 211), b])
        lower = Polygon([(85, 207), a, c, (150, 0), (85, 0)])
        serif = Polygon([a, b, (185, 195), (180, 184), (168, 175), c])
        wrong = top.union(serif)
        self.assertEqual(wrong.intersection(lower).area, 0)
        self.verify(["竖", "竖"], [wrong, lower], [top, lower.union(serif)])
        # A corner that does not continue the lower cap is insufficient.
        uneven = Polygon([(85, 230), a, c, (150, 0), (85, 0)])
        self.assertFalse(inspect(["竖", "竖"], [wrong, uneven])[1])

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
        self.verify(["横", "斜钩"], [bar.difference(notch), stem.union(spur)], [bar, stem])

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
