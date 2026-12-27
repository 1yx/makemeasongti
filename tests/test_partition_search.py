import unittest

from shapely.geometry import GeometryCollection, Polygon, box

from songti.cut.features.peer_review import branches, consensus, excursions
from songti.cut.features.shape_guard import encode, model
from songti.cut.regions.partition_search import pairs


class PartitionSearchTests(unittest.TestCase):
    def test_stacked_frames(self):
        from songti.cut.regions.grid_recut import stacked_frames

        fold = box(0, 250, 390, 280).union(box(330, 0, 390, 280))
        rail = box(0, 30, 330, 60)
        parts = [
            fold.union(box(150, 195, 210, 250)),
            box(150, 60, 210, 195).union(rail),
            box(25, -120, 240, -90),
            box(240, -260, 300, -90),
        ]
        names = ["横折", "竖", "横", "横折"]
        _, change = next(stacked_frames(parts, {1}, names))
        self.assertTrue(change[0].equals(fold))
        self.assertTrue(change[1].equals(box(150, 60, 210, 250)))
        self.assertTrue(change[2].equals(rail))
        self.assertTrue(change[3].equals(parts[2].union(parts[3])))

    def test_parallel_stems_keep_both_crossings(self):
        from songti.cut.regions.grid_recut import parallel_stems

        bar = box(0, 120, 410, 150)
        left, right = box(70, 0, 130, 300), box(240, 0, 300, 300)
        parts = [bar.union(right), box(70, 150, 130, 300), box(70, 0, 130, 120)]
        names = ["横", "竖", "竖"]
        _, fix = next(parallel_stems(parts, {0}, names))
        for i, g in enumerate([bar, left, right]):
            self.assertTrue(fix[i].equals(g))
        parts[2] = box(80, 0, 140, 120)
        self.assertFalse(list(parallel_stems(parts, {0}, names)))

    def test_repeated_shapes_require_independent_passes(self):
        from shapely.ops import unary_union

        from songti.cut.features.peer_review import local_proportions

        parts = [box(x, 0, x + 60, 90) for x in (0, 100, 200)]
        rows = [{"name": "点", "reason": "", "features": ["常规点"]} for _ in parts]
        rows[2].update(reason="局部差异", limits=[0.1, 0.2], whole=0.05)
        ink = unary_union(parts)
        self.assertTrue(local_proportions(2, parts, rows, ink))
        rows[0]["peer_check"] = {"previous": "局部差异"}
        self.assertIsNone(local_proportions(2, parts, rows, ink))

    def test_parallel_frames_use_independent_counters(self):
        from shapely.affinity import translate

        from songti.cut.regions.grid_recut import adjacent_frames

        side = Polygon([(0, 0), (60, 0), (60, 270), (66, 300), (0, 330)])
        top = Polygon([(60, 270), (320, 270), (320, 0), (380, 0), (380, 300), (66, 300)])
        foot = box(60, 30, 320, 60)
        original = [side, top, foot]
        original += [translate(g, 450) for g in original]
        parts = [original[t] for t in (3, 1, 5, 0, 4, 2)]
        _, change = next(adjacent_frames(parts, {0, 2}, ["竖", "横折", "横"] * 2))
        for i, g in enumerate(original):
            self.assertTrue(change[i].equals(g))
        parts[0] = translate(parts[0], 0, 50)
        self.assertFalse(list(adjacent_frames(parts, {0, 2}, ["竖", "横折", "横"] * 2)))

    def test_true_crossing_never_becomes_terminal(self):
        a, b = box(0, 100, 300, 130), box(100, 0, 160, 300)
        trials = list(pairs(a, b))
        self.assertTrue(trials)
        for x, y in trials:
            self.assertTrue(x.union(y).equals(a.union(b)))
            self.assertAlmostEqual(x.intersection(y).area, 1800)

    def test_horizontal_cap_return(self):
        a, b = box(0, 100, 300, 130), box(100, 0, 160, 100)
        tab = Polygon([(100, 100), (120, 85), (160, 100)])
        p, q = a.union(tab), b.difference(tab)
        self.assertTrue(list(excursions([p, q, GeometryCollection()])))
        self.assertFalse(list(excursions([a, b])))
        self.assertTrue(
            any(
                (x.equals(a) and y.equals(b)) or (y.equals(a) and x.equals(b))
                for x, y in pairs(p, q)
            )
        )

    def test_side_arm_and_vertical_tab(self):
        a = box(200, 0, 260, 400)
        b = box(0, 500, 400, 530)
        rows = [
            {"name": "竖", "features": ["垂竖"]},
            {"name": "平撇", "features": ["常规平撇"]},
        ]
        self.assertFalse(list(branches([a, b], rows)))
        self.assertEqual(
            len(
                list(
                    branches(
                        [
                            a.union(box(90, 260, 220, 284)),
                            b.union(box(180, 440, 240, 510)),
                        ],
                        rows,
                    )
                )
            ),
            2,
        )

    def test_independent_support_excludes_target_and_duplicate_donors(self):
        g = box(0, 0, 300, 30)
        v = ["齐横", "无", "无", "无", "无"]
        row = {"features": v, "name": "横", "reason": "整体差异"}
        samples = [(k, 1, *encode(g)) for k in "AABC"]
        bank = model({"横": samples})

        def check(k):
            return consensus(k, row, g, g, [], bank, {x: [v] for x in "ABC"})

        self.assertIsNone(check("A"))
        self.assertEqual(check("X"), check("Y"))
        self.assertEqual(set(check("X")["peers"]), set("ABC"))
        row["reason"] = "覆盖接缝毛刺"
        self.assertIsNone(check("X"))

    def test_coincident_order_uses_relative_positions(self):
        from songti.cut.regions.partition_search import coincident

        merged = box(0, 0, 50, 300).union(box(50, 110, 250, 145))
        rows = [{"name": "撇"}] * 2
        guides = [{"points": [[8, 80], [3, 0]]}, {"points": [[80, 38], [32, 30]]}]
        for sequence, sign in [(guides, 1), (guides[::-1], -1)]:
            pairs = list(coincident([merged, merged], rows, sequence))
            self.assertTrue(pairs)
            for (a, b), _, _ in pairs:
                self.assertLess(sign * (a.centroid.x - b.centroid.x), 0)
                self.assertTrue(a.union(b).equals(merged))

    def test_terminal_needs_matching_neighbor_and_passed_body(self):
        from songti.cut.features.peer_review import terminal_fit

        g = Polygon([(0, 0), (15, 0), (180, 310), (130, 310)])
        ink = g.union(box(-50, -100, 100, 0))
        row = {
            "name": "撇",
            "reason": "收笔切面过斜",
            "limits": [0.04, 0.09],
            "samples": 3,
            "whole": 0.02,
            "local": 0.03,
        }
        self.assertIsNone(terminal_fit(row, g, ink, []))
        self.assertIsNotNone(terminal_fit(row, g, ink, [ink.difference(g)]))
        row["local"] = 0.3
        self.assertIsNone(terminal_fit(row, g, ink, [ink.difference(g)]))

    def test_crossing_core_excludes_thin_shared_sliver(self):
        from songti.cut.regions.face_search import crossing_core

        a = box(0, 0, 500, 40)
        b = box(140, -230, 195, 310)
        self.assertTrue(crossing_core(a, b))
        self.assertFalse(crossing_core(a, box(140, 39, 190, 240)))

    def test_directed_snap_prefers_collinear_node_for_long_bridge(self):
        import numpy as np

        from songti.cut.retrieval.skeleton_projection import directed_snap

        nodes = np.array([[20, 1], [0, -43]])
        start = np.zeros(2)
        for length, expected in ((300, nodes[1]), (50, start)):
            actual = directed_snap(start, np.array([0, length]), nodes, nodes)
            np.testing.assert_equal(actual, expected)

    def test_detached_arm_requires_bar_and_complete_vertical(self):
        from songti.cut.regions.partition_search import detached_arms

        stem = box(0, 0, 60, 420)
        arm = Polygon([(60, 110), (140, 350), (195, 350), (60, 100)])
        cap = box(140, 380, 195, 540)
        bar = box(60, 350, 400, 380)
        names = ["竖", "撇", "横"]
        pieces = [stem.union(arm), cap, bar]
        self.assertFalse(list(detached_arms(pieces[:2], {0, 1}, names)))
        pairs = list(detached_arms(pieces, {0, 1}, names))
        self.assertTrue(pairs)
        for _, changes in pairs:
            self.assertTrue(changes[0].equals(stem))
            self.assertEqual(changes[1].intersection(bar).area, 55 * 30)
            self.assertTrue(changes[1].covers(arm))

    def test_missing_right_stem_recovers_only_from_distinct_side_branch(self):
        from songti.cut.regions.partition_search import nested_slots

        left = box(0, 0, 60, 500)
        right = box(300, 20, 360, 560)
        arm = box(360, 230, 530, 260)
        names = ["竖", "竖", "平点"]

        def recover(g):
            return list(nested_slots([box(0, 120, 60, 500), left, g], {0, 1, 2}, names))

        self.assertFalse(recover(right))
        options = recover(right.union(arm))
        self.assertTrue(options)
        for _, change in options:
            for i, expected in enumerate([left, right, arm]):
                self.assertTrue(change[i].equals(expected))

    def test_stacked_horizontal_order_keeps_separate_dot(self):
        from songti.cut.regions.partition_search import stacked_bars

        top = box(0, 150, 400, 180)
        lower = box(0, 50, 400, 80)
        dot = box(140, 222, 220, 274)
        stem = box(-170, 0, -100, 330)
        names = ["竖", "点", "横", "横"]
        options = list(stacked_bars([stem.union(dot), top, lower, lower], {0, 1, 2, 3}, names))
        self.assertTrue(options)
        for _, change in options:
            for i, expected in enumerate([stem, dot, top, lower]):
                self.assertTrue(change[i].equals(expected))

    def test_serif_intersection_keeps_through_crossing_and_frame_disjoint(self):
        from shapely.ops import unary_union

        from songti.cut.regions.partition_search import crossed_serifs

        pie = Polygon([(-100, 65), (-100, 123), (180, 263), (180, 205)])
        stem = Polygon([(0, 0), (60, 0), (60, 158), (70, 200), (0, 230)])
        fold = Polygon([(110, 170), (170, 200), (350, 200), (350, 0), (290, 0), (290, 170)])
        ps = [pie, stem, fold]
        result = list(crossed_serifs(ps, {1}, ["撇", "竖", "横折"]))
        self.assertTrue(result)
        for _, choice in result:
            self.assertEqual(choice[2].intersection(pie).area, 0)
            self.assertTrue(choice[1].intersection(pie).area > 0)
            self.assertAlmostEqual(
                unary_union(ps).symmetric_difference(unary_union(list(choice.values()))).area,
                0,
            )

    def test_top_fragment_restores_sweep_across_complete_bar(self):
        from songti.cut.regions.partition_search import cap_across_rail

        bar = box(0, 200, 400, 230)
        cap = Polygon([(180, 230), (250, 230), (280, 288), (200, 310)])
        lower = Polygon([(165, 200), (235, 200), (35, 10), (20, 20)])
        options = list(cap_across_rail([bar.union(cap), lower], {0}, ["横折钩", "撇"]))
        self.assertTrue(options)
        for _, change in options:
            self.assertTrue(change[0].equals(bar))
            self.assertTrue(change[1].covers(cap))
            self.assertAlmostEqual(change[1].intersection(bar).area, 70 * 30)

    def test_crossing_needs_continuation_not_a_fold_or_contact(self):
        from songti.cut.regions.partition_search import cap_across_rail

        rail = box(0, 200, 400, 230)
        lower = Polygon([(165, 200), (235, 200), (35, 10), (20, 20)])
        for cap in (
            box(180, 230, 250, 238),
            box(155, 230, 258, 290),
            Polygon([(180, 230), (250, 230), (100, 285), (45, 285)]),
        ):
            self.assertFalse(list(cap_across_rail([rail.union(cap), lower], {0}, ["横折钩", "撇"])))
        self.assertFalse(list(cap_across_rail([rail, lower], {0}, ["横", "撇"])))
        end = rail.union(box(330, 230, 400, 280))
        near_end = Polygon([(315, 200), (385, 200), (185, 10), (170, 20)])
        self.assertFalse(list(cap_across_rail([end, near_end], {0}, ["横折", "撇"])))

    def test_folded_vertical_uses_its_horizontal_rail(self):
        from songti.cut.regions.partition_search import cap_across_rail

        bar = box(0, 200, 400, 230).union(box(0, 230, 60, 460))
        cap = Polygon([(180, 230), (250, 230), (280, 288), (200, 310)])
        lower = Polygon([(165, 200), (235, 200), (35, 10), (20, 20)])
        _, fixed = next(cap_across_rail([bar.union(cap), lower], {1}, ["竖折", "撇"]))
        self.assertTrue(fixed[0].equals(bar))
        self.assertTrue(fixed[1].covers(cap))
        self.assertTrue(fixed[0].union(fixed[1]).equals(bar.union(lower).union(cap)))

    def test_partial_crossing_requires_both_strokes_and_no_regression(self):
        from songti.cut.regions.partition_search import RAIL_CROSSING, verified_crossing

        def checks(*reasons):
            return [{"reason": reason} for reason in reasons]

        changes = [{"rule": RAIL_CROSSING, "strokes": [2, 3]}]
        before = checks("待定位", "横缘突变", "", "")
        self.assertTrue(verified_crossing(changes, before, checks("待定位", "", "", "")))
        self.assertFalse(verified_crossing(changes, before, checks("", "", "接缝异常", "")))
        self.assertFalse(verified_crossing(changes, before, checks("", "", "", "缺笔")))
        self.assertFalse(verified_crossing(changes, before, checks("", "折后倾角异常", "", "")))

    def test_aligned_counters_reconstruct_each_rail(self):
        from shapely.ops import unary_union

        from songti.cut.regions.grid_recut import divide

        outer = box(-60, -30, 0, 380)
        fold = box(60, 270, 360, 300).union(box(300, 30, 360, 300))
        mid = Polygon([(0, 185), (5, 160), (420, 160), (420, 190), (0, 190)])
        foot = box(60, 50, 300, 80)
        stem = box(120, 0, 180, 360)
        parts = [outer, fold, mid, foot, stem]
        ink = unary_union(parts)
        options = list(divide(ink))
        self.assertTrue(options)
        for trial in options:
            for ref, actual in zip(parts, trial, strict=True):
                self.assertTrue(ref.equals(actual))
        self.assertFalse(list(divide(ink.difference(box(220, 75, 240, 110)))))
