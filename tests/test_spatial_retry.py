import unittest

import numpy as np
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from engine.joint_seam import solid
from engine.spatial_retry import (
    bands,
    best_window,
    compatible,
    contact_tips,
    counter_frames,
    extend_approach,
    fill_missing,
    layout_axes,
    match_counters,
    preserves_order,
    recover_bodies,
    runs,
)


class SpatialRecovery(unittest.TestCase):
    def test_nested_placement_obeys_both_ids_axes_in_font_coordinates(self):
        atoms = [
            {"path": p}
            for p in [["root[0]", "left[0]"], ["root[0]", "left[1]"], ["root[1]"]]
        ]
        models = {
            k: {"glyph": {"operator": op}} for k, op in [("root", "⿰"), ("left", "⿱")]
        }
        plan = [
            {"slots": [j], "bounds": [[x, y], [x + 10, y + 10]]}
            for j, x, y in [(3, 50, 25), (2, 0, 0), (1, 0, 50)]
        ]
        axes = list(layout_axes(atoms, plan, models))
        self.assertTrue(preserves_order(plan, axes))
        for i in (0, 1):
            swapped = [m.copy() for m in plan]
            swapped[i]["bounds"], swapped[2]["bounds"] = (
                swapped[2]["bounds"],
                swapped[i]["bounds"],
            )
            self.assertFalse(preserves_order(swapped, axes))

    def test_neighbor_span_disambiguates_repeated_ink(self):
        tile = np.zeros((32, 32), dtype=np.uint8)
        tile[12:16, :] = tile[:, 6:10] = 255
        goal = np.zeros((128, 128), dtype=np.uint8)
        goal[8:40, 32:64] = goal[72:104, 32:64] = tile
        args = goal, tile, np.array([[32, 8], [64, 40]]), [32, 32]
        self.assertEqual(best_window(*args)[1], (32, 8, 32, 32))
        self.assertEqual(best_window(*args, expected=[48, 88])[1], (32, 72, 32, 32))
        self.assertEqual(np.count_nonzero(goal), 2 * np.count_nonzero(tile))

    def test_dot_below_roof_is_not_a_roof_dot(self):
        expected = [
            np.array(a)
            for a in [[(50, 100), (60, 85)], [(10, 80), (98, 80)], [(10, 80), (0, 0)]]
        ]
        self.assertTrue(compatible(expected, [a * 5 + 90 for a in expected]))
        self.assertFalse(compatible(expected, [expected[0] - [0, 80], *expected[1:]]))

    def test_nested_repeats_and_interleaving_ignore_character_identity(self):
        for name in ["奭", "甲"]:
            atoms = [{"path": [name + "[0]", "outer"]}]
            for index in (0, 1):
                atoms.extend([{"path": [name + "[1]", f"inner[{index}]", "bar"]}] * 2)
            atoms.extend([atoms[0], atoms[0]])
            self.assertEqual(list(runs([1, 2, 3, 4], atoms)), [[1, 2], [3, 4]])
            self.assertEqual(list(runs([0, 5, 6], atoms)), [[0], [5, 6]])

    def test_crossed_rows_stay_distinct_from_adjacent_column(self):
        shape = unary_union(
            [box(0, 100, 300, 130), box(110, 0, 165, 220), box(480, 100, 780, 130)]
        )
        self.assertEqual(bands(shape), [(130, 0, 300), (130, 480, 780)])

    def test_missing_branch_requires_connected_disjoint_repartition(self):
        stem, branch = box(0, 0, 60, 320), box(60, 120, 220, 180)
        ink = stem.union(branch)
        guides = [np.array([[30, 310], [30, 10]]), np.array([[65, 150], [215, 150]])]
        for cells in [[stem, branch], [ink]]:
            result = ([ink, Polygon()], [stem, branch], guides, [], {}, cells, ink)
            options = list(fill_missing(result))
            self.assertTrue(options)
            first, second = options[0][0]
            self.assertTrue(first.equals(stem) and second.equals(branch))
            self.assertTrue(solid(first) and solid(second))
            self.assertEqual(first.intersection(second).area, 0)
            self.assertTrue(first.union(second).equals(ink))
        guides[1] += [300, 0]
        self.assertEqual(list(fill_missing(result)), [])

    def test_duplicate_guide_cannot_create_a_second_stroke(self):
        p = box(0, 0, 60, 300)
        guide = np.array([[30, 10], [30, 290]])
        self.assertEqual(
            list(
                fill_missing(([p, Polygon()], [p, p], [guide, guide], [], {}, [p], p))
            ),
            [],
        )

    def test_containment_flip_even_without_center_inversion(self):
        frame = [(0, 100), (100, 100), (100, 0)]
        inside = [(30, 50), (70, 50)]
        beyond = [(-45, 50), (145, 50)]
        self.assertFalse(compatible([frame, inside], [frame, beyond]))
        self.assertTrue(compatible([frame, inside], [frame, [(0, 50), (100, 50)]]))
        self.assertFalse(compatible([frame, inside], [frame]))
        self.assertFalse(compatible([frame, inside], [frame, []]))

    def test_diagonal_is_not_a_frame(self):
        diagonal = [(0, 100), (100, 0)]
        self.assertTrue(
            compatible(
                [diagonal, [(30, 50), (70, 50)]], [diagonal, [(-45, 50), (145, 50)]]
            )
        )

    def test_regroup_obeys_nested_operand_and_drops_stale_source(self):
        from engine.spatial_retry import regroup

        for name in ("墉", "甲"):
            atoms = [{"path": [name + "[0]", f"inner[{i}]"]} for i in (0, 1, 1)]
            groups = [
                {"char": "source", "slots": [j + 1], "bounds": [[j, 0], [j + 1, 5]]}
                for j in range(3)
            ]
            a, b = regroup(atoms, groups, {2})
            self.assertEqual(a, groups[0])
            self.assertNotIn("char", b)
            self.assertEqual(b["slots"], [2, 3])
            np.testing.assert_equal(np.asarray(b["bounds"]), [[1, 0], [3, 5]])
            self.assertEqual(list(regroup(atoms, groups, {0})), groups)

    def test_side_by_side_reversal(self):
        a = np.array([[0, 100], [0, 20]])
        b = a + [70, 0]
        self.assertFalse(compatible([a, b], [b, a]))
        self.assertTrue(compatible([a, b], [a * [2, 3], b * [2, 3]]))

    def test_reservation_can_displace_an_earlier_choice(self):
        from engine.spatial_retry import body_anchors

        self.assertEqual(
            body_anchors({0: [1, 2], 1: [1, 3], 2: [3, 1]}), {1: 1, 2: 0, 3: 2}
        )
        self.assertIsNone(body_anchors({0: [1], 1: [1]}))

    def test_joint_repartition_more_than_three_empty_slots(self):
        cells = [box(0, y, 220, y + 40) for y in range(0, 200, 40)]
        guides = [[(5, y + 20), (215, y + 20)] for y in range(0, 200, 40)]
        ink = unary_union(cells)
        initial = [ink] + [Polygon()] * 4
        for order in (cells, cells[::-1]):
            trial = next(fill_missing((initial, cells, guides, [], {}, order, ink)))
            self.assertTrue(all(a.equals(b) for a, b in zip(trial[0], cells)))
            self.assertEqual(sum(p.area for p in trial[0]), ink.area)

    def test_joint_repartition_locks_through_crossing(self):
        from engine.spatial_retry import redistribute

        h, v, extra = box(0, 80, 200, 120), box(80, 0, 120, 200), box(200, 80, 300, 120)
        cells = [
            h.intersection(v),
            *h.difference(v).geoms,
            *v.difference(h).geoms,
            extra,
        ]
        guides = [
            [(0, 100), (200, 100)],
            [(100, 0), (100, 200)],
            [(200, 100), (300, 100)],
        ]
        initial = [h.union(extra), v, Polygon()]
        trial = next(
            redistribute(
                (initial, [h, v, extra], guides, [], {}, cells, unary_union(cells))
            )
        )
        self.assertTrue(trial[0][0].intersection(trial[0][1]).equals(h.intersection(v)))
        self.assertTrue(trial[0][2].equals(extra))

    def test_beveled_cap_cannot_consume_the_whole_right_edge(self):
        from engine.pie_rules import measure

        poly = Polygon([(0, 100), (30, 100), (70, 80), (15, 88)])
        with self.assertRaisesRegex(ValueError, "short edge"):
            measure(poly, ["长撇", "无", "无", "无", "无"])


class RevisionTests(unittest.TestCase):
    def test_transfer_revision_requires_known_pair_and_opt_in(self):
        import dual_rounds as dual

        modules = sorted((dual.root / "engine").glob("*.py"))
        i = 4 + [p.name for p in modules].index("transfer.py")
        old = dict(rules="r", seeds={}, kai="k", inputs=["input"] * (4 + len(modules)))
        old["inputs"][i] = "3603dcab708eee84377df6dfe070a1ef753cf9da5a47229eed9a187eb400f807"
        new = dict(old, inputs=old["inputs"].copy())
        new["inputs"][i] = "6cdb8f44e954a797b82fe985b35208b2140816608ff39bed6f5875fd2f43276f"
        self.assertEqual(dual.check_refresh(old, new, revised=True), [])
        with self.assertRaises(ValueError):
            dual.check_refresh(old, new)
        old["inputs"][i] = new["inputs"][i]
        new["inputs"][i] = "5b11ccd5fbfa307f250c1e63aaecacb271401e326aac11bab38d195051e24507"
        self.assertEqual(dual.check_refresh(old, new, revised=True), [])
        with self.assertRaises(ValueError):
            dual.check_refresh(old, new)
        old["inputs"][i] = "unknown"
        with self.assertRaises(ValueError):
            dual.check_refresh(old, new, revised=True)


    def test_only_known_new_modules_can_be_inserted_in_round_seven(self):
        import dual_rounds as dual

        modules = sorted((dual.root / "engine").glob("*.py"))
        modules += sorted((dual.root / "engine").glob("*.mjs"))
        names = [p.name for p in modules]
        old_names = [n for n in names if n not in {"pie_audit.py", "spatial_retry.py"}]
        old = {
            "rules": "r",
            "seeds": {},
            "kai": "k",
            "inputs": ["input"] * 4 + old_names,
        }
        new = dict(old, inputs=["input"] * 4 + names)
        self.assertEqual(dual.check_refresh(old, new, revised=True), [])
        with self.assertRaises(ValueError):
            dual.check_refresh(old, new)
        new["inputs"][4 + names.index("transfer.py")] = "unexpected change"
        with self.assertRaises(ValueError):
            dual.check_refresh(old, new, revised=True)


class NativeWindows(unittest.TestCase):
    @staticmethod
    def frame(x):
        return box(x, 0, x + 180, 180).difference(box(x + 50, 40, x + 130, 140))

    @staticmethod
    def atoms(x):
        return [
            {"feature": n, "points": p}
            for n, p in [
                ("竖", [(x, 170), (x, 10)]),
                ("横折", [(x, 170), (x + 160, 170), (x + 160, 10)]),
                ("横", [(x, 10), (x + 160, 10)]),
            ]
        ]

    def test_neighbor_anchors_attached_window(self):
        ink = unary_union([self.frame(200), self.frame(440), box(0, 90, 210, 110)])
        for name in ("甲", "乙"):
            atoms = self.atoms(210) + self.atoms(450)
            for atom in atoms:
                atom["path"] = [name]
            found = match_counters(
                atoms, ink, [box(130, 0, 310, 180)] * 3 + [box(410, 0, 590, 180)] * 3
            )
            np.testing.assert_allclose(found[(0, 1, 2)], [[200, 0], [380, 180]])
            np.testing.assert_allclose(found[(3, 4, 5)], [[440, 0], [620, 180]])

    def test_ties_do_not_take_a_window(self):
        ink = self.frame(0).union(self.frame(220))
        self.assertFalse(
            match_counters(self.atoms(100), ink, [box(110, 0, 290, 180)] * 3)
        )
        self.assertFalse(
            match_counters(self.atoms(0) * 2, self.frame(0), [box(0, 0, 180, 180)] * 6)
        )

    def test_stacked_windows_require_spanning_bar(self):
        ink = self.frame(0)
        ink = ink.union(box(0, 75, 180, 105))
        atoms = self.atoms(0)
        self.assertEqual([n for n, *_ in counter_frames(ink)], [2])
        self.assertFalse(match_counters(atoms, ink, [ink] * 3))
        atoms.insert(2, {"feature": "横", "points": [(0, 90), (160, 90)]})
        self.assertTrue(match_counters(atoms, ink, [ink] * 4))
        atoms[2]["points"][1] = (90, 90)
        self.assertFalse(match_counters(atoms, ink, [ink] * 4))
        triangle = Polygon([(40, 40), (140, 40), (90, 140)])
        self.assertFalse(list(counter_frames(box(0, 0, 180, 180).difference(triangle))))

    def test_diagonal_contact_requires_ink_across_neck(self):
        neck = unary_union([box(0, 0, 80, 100), box(80, 90, 180, 190)])
        self.assertEqual([p.tolist() for p in contact_tips(neck)], [[80, 90]])
        self.assertFalse(
            list(contact_tips(box(0, 0, 180, 180).difference(box(80, 90, 90, 190))))
        )

    def test_extend_only_a_free_diagonal_aimed_at_the_neck(self):
        ink = unary_union([box(0, 0, 80, 100), box(80, 90, 180, 190)])
        frames = {(1, 2, 3): np.array([[120, 0], [300, 110]])}

        def run(end, anchored=False):
            block = {
                "char": "甲",
                "slots": [1],
                "bounds": [[115, 110], [330, 340]],
                "anchors": anchored,
            }
            guide = np.array([[180, 150], end])
            changed = list(
                extend_approach([block], frames, [{"feature": "撇"}], ink, [guide])
            )
            return changed, block["bounds"][0]

        self.assertEqual(run([120, 114]), ([0], [80, 90]))
        self.assertEqual(run([120, 114], True), ([], [115, 110]))
        self.assertEqual(run([174, 112]), ([], [115, 110]))


class BodyRecovery(unittest.TestCase):
    def draft(self, parts, priors, guides):
        ink = unary_union(parts)
        return parts, priors, guides, [], {}, [ink], ink

    def test_multiple_short_seams_preserve_shared_crossing(self):
        stem = box(0, 0, 60, 300)
        bars = [box(60, y, 150, y + 8) for y in (40, 210)]
        cross = box(-90, 130, 180, 160)
        owner = unary_union([stem, *bars])
        draft = self.draft(
            [owner, Polygon(), Polygon(), cross],
            [stem, *bars, cross],
            [
                [(30, 290), (30, 10)],
                [(65, 44), (145, 44)],
                [(65, 214), (145, 214)],
                [(-80, 145), (175, 145)],
            ],
        )
        trial = recover_bodies(draft)
        for p, q in zip(trial[0], draft[1], strict=True):
            self.assertTrue(p.equals(q))
        self.assertEqual(len(trial[4]), 2)
        self.assertEqual(len(trial[5]), 3)
        self.assertTrue(unary_union(trial[5]).equals(draft[-1]))
        self.assertTrue(draft[0][1].is_empty)
        self.assertTrue(
            trial[0][0].intersection(cross).equals(owner.intersection(cross))
        )

    def test_two_bridges_required_around_window(self):
        stem = box(0, 0, 40, 240)
        fold = unary_union(
            [box(40, 30, 180, 60), box(40, 180, 180, 210), box(150, 30, 180, 210)]
        )
        draft = self.draft(
            [fold.union(stem), Polygon()],
            [fold, stem],
            [[(50, 195), (165, 195), (165, 45), (50, 45)], [(20, 230), (20, 10)]],
        )
        trial = recover_bodies(draft)
        self.assertEqual(len(trial[4]), 2)
        self.assertTrue(trial[0][1].equals(stem))
        self.assertTrue(trial[0][0].equals(fold))
        self.assertEqual(len(trial[5]), 2)

    def test_duplicate_claims_and_crossing_are_not_separable(self):
        stem = box(0, 0, 60, 300)
        tip = box(60, 60, 150, 80)
        guide = [(65, 70), (145, 70)]
        draft = self.draft(
            [stem.union(tip), Polygon(), Polygon()],
            [stem, tip, tip],
            [[(30, 290), (30, 10)], guide, guide],
        )
        self.assertIs(recover_bodies(draft), draft)
        cross = box(80, 0, 110, 120)
        draft = self.draft(
            [stem.union(tip), Polygon(), cross],
            [stem, tip, cross],
            [[(30, 290), (30, 10)], guide, [(95, 115), (95, 5)]],
        )
        self.assertIs(recover_bodies(draft), draft)

    def test_detached_body_is_refit_only_when_near_and_unique(self):
        bar = box(0, 0, 360, 30)
        dot = box(210, 60, 270, 130)
        for x, ok in [(185, True), (10, False)]:
            draft = self.draft(
                [bar.union(dot), Polygon()],
                [bar, box(x, 40, x + 60, 110)],
                [[(10, 15), (355, 15)], [(x + 15, 95), (x + 45, 50)]],
            )
            trial = recover_bodies(draft)
            self.assertEqual(trial[0][1].equals(dot), ok)
            if ok:
                self.assertTrue(trial[1][1].equals(dot))
                np.testing.assert_allclose(trial[2][1], [[225, 115], [255, 70]])

    def test_native_contacts_on_saved_transfers(self):
        import json
        from pathlib import Path

        from shapely import from_wkt

        # Fixed pre-repair geometry. The adjacent parallel bars and the guide
        # inside a fold do not supply a boundary for a new stroke.
        expected = {"臍": 2, "籌": 1, "飙": None, "饜": -1, "鹹": -1}
        for row in json.loads(
            Path(__file__).with_name("bridge_cases.json").read_text()
        ):
            key = row["char"]
            bridges = expected[key]
            if key == "飙":
                bridges = 0 if row["slots"][1] == 4 else 1
            for label in [key, "甲"]:
                with self.subTest(source=key, slots=row["slots"], label=label):
                    carrier = from_wkt(row["owner"])
                    draft = self.draft(
                        [carrier, Polygon()],
                        list(map(from_wkt, row["priors"])),
                        row["guides"],
                    )
                    draft[3].append({"char": label, "slots": row["slots"]})
                    q = recover_bodies(draft)
                    if bridges == -1:
                        self.assertIs(q, draft)
                        continue
                    self.assertTrue(all(map(solid, q[0])))
                    self.assertTrue(unary_union(q[0]).equals(carrier))
                    self.assertEqual(q[0][0].intersection(q[0][1]).area, 0)
                    self.assertEqual(len(q[4]), bridges)
