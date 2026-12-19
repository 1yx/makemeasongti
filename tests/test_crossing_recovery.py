import unittest

from shapely.geometry import Polygon, box

from engine.native_evidence import joined_rails
from engine.partition_search import (
    broken_axes,
    cap_across_rail,
    restore_bars,
    sweep_over_stem,
)


class CrossingRecovery(unittest.TestCase):
    def test_missing_bar_requires_four_arms(self):
        bar = box(10, 100, 350, 130)
        stem = box(130, 0, 190, 240)
        _, changed = next(
            broken_axes([stem.union(bar), Polygon()], {0, 1}, ["竖", "横"])
        )
        self.assertTrue(changed[0].equals(stem))
        self.assertTrue(changed[1].equals(bar))
        tee = stem.union(box(130, 100, 350, 130))
        self.assertFalse(list(broken_axes([tee, Polygon()], {0, 1}, ["竖", "横"])))

    def test_join_right_bar(self):
        stem = box(150, 0, 210, 300)
        bar = box(0, 100, 350, 130)
        _, m = next(
            restore_bars(
                [stem.union(box(210, 100, 350, 130)), box(0, 100, 150, 130)],
                {0},
                ["竖", "横"],
            )
        )
        self.assertTrue(m[0].equals(stem))
        self.assertTrue(m[1].equals(bar))

    def test_separate_island_needs_empty_slot(self):
        a, b = box(0, 0, 20, 30), box(50, 50, 100, 120)
        self.assertEqual(
            len(list(broken_axes([a.union(b), Polygon()], {0, 1}, ["竖弯钩", "点"]))), 2
        )
        self.assertFalse(list(broken_axes([a.union(b), a], {0, 1}, ["竖弯钩", "点"])))

    def test_flat_sweep(self):
        bar = box(0, 200, 400, 230)
        cap = Polygon([(180, 230), (250, 230), (280, 288), (200, 310)])
        lower = Polygon([(165, 200), (235, 200), (35, 10), (20, 20)])
        _, m = next(cap_across_rail([bar.union(cap), lower], {0}, ["横", "平撇"]))
        self.assertTrue(m[0].equals(bar))
        self.assertTrue(m[1].covers(cap))

    def test_stem_crown(self):
        stem = Polygon([(200, 0), (260, 0), (260, 180), (270, 205), (200, 170)])
        sweep = Polygon(
            [
                (20, 80),
                (200, 170),
                (270, 205),
                (400, 270),
                (400, 320),
                (230, 235),
                (200, 250),
                (200, 220),
                (20, 110),
            ]
        )
        _, m = next(sweep_over_stem([sweep, stem], {0}, ["撇", "竖"]))
        self.assertTrue(m[0].union(m[1]).equals(stem.union(sweep)))
        self.assertTrue(m[1].bounds[3] == 250)

    def test_fold_with_obscured_crest_cannot_grow_a_branch(self):
        fold = Polygon(
            [
                (0, 300),
                (5, 330),
                (340, 330),
                (370, 355),
                (420, 295),
                (420, 15),
                (360, 0),
                (360, 300),
            ]
        )
        cap = Polygon([(370, 355), (420, 295), (500, 390)])

        def proof(p):
            return joined_rails("横折", "局部差异", p, p.union(cap), [cap])

        self.assertTrue(proof(fold))
        self.assertFalse(proof(fold.union(box(410, 175, 500, 205))))
        self.assertFalse(proof(fold.difference(box(390, 175, 500, 205))))

    def test_frame_bank_precedes_fold_even_when_left_of_prior_stem(self):
        from engine.island_search import slot_conflict

        fold = box(100, 200, 380, 230).union(box(320, 10, 380, 230))
        bank = box(40, 0, 100, 240)
        top = box(180, 230, 240, 450)
        parts = [top, box(240, 320, 360, 350), bank, fold]
        names = ["竖", "横", "竖", "横折"]
        self.assertTrue(slot_conflict(0, 2, bank, top, names, parts))
        self.assertFalse(slot_conflict(0, 2, top, bank, names, parts))

    def test_repeated_axes(self):
        from engine.island_search import reversed_pair

        low = box(10, 50, 250, 80)
        high = box(15, 200, 310, 230)
        self.assertTrue(reversed_pair(0, 1, low, high))
        self.assertFalse(reversed_pair(0, 1, high, low))
        self.assertFalse(reversed_pair(0, 1, low, box(400, 200, 600, 230)))

    def test_no_missing_ink_in_stacked_rails(self):
        top = box(10, 300, 310, 330)
        lower = box(10, 140, 310, 170)
        stem = box(130, 0, 190, 300)
        ps = [
            top.union(box(130, 220, 190, 300)),
            lower.union(box(130, 100, 190, 195)),
            box(130, 0, 190, 100),
        ]
        names = ["横", "横", "竖"]
        self.assertFalse(list(broken_axes(ps, {0, 1}, names)))
        ps[1] = lower.union(box(130, 100, 190, 220))
        _, m = next(broken_axes(ps, {0, 1}, names))
        self.assertTrue(m[2].equals(stem))
        self.assertTrue(m[1].equals(lower))

    def test_crossing_tip_requires_both_continuations(self):
        from engine.seam_review import contact_risks

        bar = box(0, 100, 400, 130)
        sweep = Polygon(
            [
                (150, 100),
                (152, 130),
                (161, 133),
                (162, 130),
                (172, 100),
                (232, -80),
                (138, -80),
            ]
        )
        self.assertFalse(list(contact_risks([bar, sweep])))
        tee = sweep.intersection(box(0, 0, 400, 130))
        self.assertTrue(list(contact_risks([bar, tee])))
        jagged = Polygon(
            [
                (150, 100),
                (152, 130),
                (161, 133),
                (162, 130),
                (172, 100),
                (220, 95),
                (232, -80),
                (138, -80),
            ]
        )
        self.assertTrue(list(contact_risks([bar, jagged])))

    def test_merge_only_equal_ink_regions(self):
        from shapely.ops import unary_union

        from engine.draft_regions import merge

        def draft(ps, failed):
            ids = list(range(len(ps)))
            return (
                (ps, ps, ids, ids, {}, [], unary_union(ps)),
                [],
                {"checks": [{"reason": "bad" if i in failed else ""} for i in ids]},
            )

        a, b, c, d = [box(x, 0, x + 10, 10) for x in (0, 10, 40, 50)]
        first = draft([a.union(b), Polygon(), c, d], {0, 1})
        second = draft([a, b, c.union(d), Polygon()], {2, 3})
        trials = list(merge([first, second]))
        self.assertEqual(len(trials), 1)
        self.assertEqual(trials[0][0][0], [a, b, c, d])
        lost = draft([a, box(10, 0, 19, 10), c.union(d), Polygon()], {2, 3})
        self.assertFalse(list(merge([first, lost])))

    def test_repeat_bars_require_continuous_stem(self):
        from engine.frame_repair import abutting_bars

        p = Polygon(
            [(0, 0), (320, 0), (320, 30), (170, 30), (115, 80), (75, 30), (0, 30)]
        )
        q = box(380, 0, 590, 30)
        stem = box(320, -100, 380, 110)
        names = ["横", "竖", "横"]
        _, m = next(abutting_bars([p, stem, q], {0}, names))
        self.assertTrue(m[2].covers(stem.intersection(box(0, 0, 590, 30))))
        self.assertFalse(list(abutting_bars([p, box(320, 4, 380, 110), q], {0}, names)))

    def test_fragment_is_not_a_stem_reference(self):
        from engine.native_evidence import native_terminal

        a = box(0, 0, 100, 70)
        neighbor = box(0, 70, 100, 120).union(box(150, 150, 170, 180))
        row = {
            "features": ["横直撇"],
            "name": "横撇",
            "reason": "笔段或覆盖区无法可靠定位",
        }
        self.assertIsNone(native_terminal(row, a, a.union(neighbor), [neighbor]))

    def test_paired_stems_preserve_both_crossings_and_cap(self):
        from engine.frame_repair import paired_stems

        cap = Polygon([(460, 130), (490, 170), (540, 130)])
        bar = box(0, 100, 540, 130).union(cap)
        left = box(120, 0, 180, 240)
        right = box(320, 0, 380, 240)
        arm = box(0, 100, 120, 130)
        rest = bar.intersection(box(180, 0, 540, 240))
        names = ["横", "竖", "竖"]
        _, result = next(paired_stems([arm, left, right.union(rest)], {2}, names))
        for i, expected in enumerate([bar, left, right]):
            self.assertTrue(result[i].equals(expected))
        # A second stem ending at the rail gives no evidence of a crossing.
        tee = box(320, 0, 380, 100).union(rest)
        self.assertFalse(list(paired_stems([arm, left, tee], {2}, names)))

    def test_arms_detached_from_two_frames(self):
        from engine.frame_repair import orphan_axes

        wall = box(0, 500, 220, 530).union(box(160, 300, 220, 530))
        other = box(300, 500, 520, 530).union(box(460, 300, 520, 530))
        stem = box(220, 0, 280, 240)
        bar = box(0, 100, 520, 130)
        parts = [
            wall.union(box(0, 100, 220, 130)),
            other.union(box(280, 100, 520, 130)),
            stem,
            Polygon(),
        ]
        names = ["横折", "横折", "竖", "横"]
        _, result = next(orphan_axes(parts, set(range(4)), names))
        for i, expected in enumerate([wall, other, stem, bar]):
            self.assertTrue(result[i].equals(expected))
        parts[2] = box(220, 0, 280, 130)
        self.assertFalse(list(orphan_axes(parts, set(range(4)), names)))

    def test_double_cross_requires_reentrant_corners(self):
        from engine.frame_repair import double_cross

        bar = box(0, 100, 410, 130)
        ends = box(160, 0, 220, 100).union(box(160, 130, 220, 240))
        parts = [bar, ends, Polygon(), Polygon(), Polygon()]
        self.assertFalse(
            list(double_cross(parts, {0}, ["横", "斜钩", "平撇", "横", "撇"]))
        )

    def test_disconnected_rails_and_empty_slot_are_repaired_together(self):
        from engine.frame_repair import parallel_runs

        stem = box(200, 0, 260, 300)
        upper = box(0, 240, 200, 270)
        lower = box(0, 120, 200, 150)
        dot = Polygon([(20, 120), (70, 120), (100, 45)])
        sweep = Polygon([(390, 120), (450, 120), (325, 45)])
        parts = [
            upper.union(lower.union(dot)),
            box(260, 240, 480, 270),
            stem,
            Polygon(),
            box(260, 120, 480, 150).union(sweep),
        ]
        names = ["横", "横", "竖", "点", "撇"]
        _, m = next(parallel_runs(parts, {0, 3, 4}, names))
        self.assertTrue(m[0].equals(box(0, 240, 480, 270)))
        self.assertTrue(m[1].equals(box(0, 120, 480, 150)))
        self.assertTrue(m[2].equals(stem))
        self.assertTrue(m[3].equals(dot))
        self.assertTrue(m[4].equals(sweep))
        parts[2] = box(200, 150, 260, 300)
        self.assertFalse(list(parallel_runs(parts, {0, 3, 4}, names)))
