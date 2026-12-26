"""The generation cache ends at the glyph boundary, never at process shutdown."""

from unittest import TestCase
from unittest.mock import Mock, patch

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from songti.cut.recovery import LOCAL_REPAIR_LIMIT, search_regions
from songti.cut.regions.draft_regions import merge, selected_matches
from songti.cut.retrieval.islands import region_ink
from songti.cut.retrieval.transfer import lookup, spatial_sample, strict_operands
from songti.cut.retrieval.trials import blocks, layout, search_scope


class TrialScope(TestCase):
    def test_local_edits_are_isolated_across_attempts(self):
        compute = Mock(side_effect=lambda: ([1], [], dict(passed=False)))
        with search_scope("甲"):
            first = layout("甲", compute)
            first[0][0] = 7
            second = layout("甲", compute)
            self.assertEqual(second[0], [1])
            second[0][0] = 9
            self.assertEqual(layout("甲", compute)[0], [1])
            compute.assert_called_once()
            layout("乙", compute)
            self.assertEqual(compute.call_count, 2)
        with search_scope("甲"):
            layout("甲", compute)
        self.assertEqual(compute.call_count, 3)

    def test_anchor_and_role_changes_invalidate_the_placement(self):
        make = Mock(side_effect=lambda: ([7], {}))
        with search_scope("乙"):
            blocks("乙", 0, make)
            blocks("乙", 0, make)
            blocks("乙", 1, make)
            for variable, value in (
                (lookup, "other"),
                (strict_operands, ("bound",)),
                (region_ink, {}),
                (spatial_sample, "spread"),
            ):
                token = variable.set(value)
                try:
                    blocks("乙", 0, make)
                finally:
                    variable.reset(token)
        self.assertEqual(make.call_count, 6)

    def test_replay_exposes_prior_sampling_to_the_wider_search(self):
        def run():
            spatial_sample.set("sampled")
            return ([3], {})

        compute = Mock(side_effect=run)
        with search_scope("丙"):
            for _ in range(2):
                token = spatial_sample.set("track")
                try:
                    blocks("丙", 0, compute)
                    self.assertEqual(spatial_sample.get(), "sampled")
                finally:
                    spatial_sample.reset(token)
        compute.assert_called_once()

    def test_exceptions_do_not_escape_into_the_next_scope(self):
        compute = Mock(side_effect=[ValueError("unavailable"), ([1], {})])
        with self.assertRaises(ValueError), search_scope("丁"):
            blocks("丁", 0, compute)
        self.assertEqual(blocks("丁", 0, compute)[0], [1])


class RegionOwnership(TestCase):
    def test_match_slice_preserves_source_offset_and_discontinuous_target(self):
        source = dict(
            char="甲", source=4, slots=[2, 6, 9, 11], outline_classes=["a", "b", "c", "d"]
        )
        selected = list(selected_matches([source], {1, 8, 10}))
        self.assertEqual([r["source"] for r in selected], [4, 6])
        self.assertEqual([r["slots"] for r in selected], [[2], [9, 11]])
        self.assertEqual(selected[-1]["outline_classes"], ["c", "d"])
        self.assertEqual(source["slots"], [2, 6, 9, 11])

    def test_merge_uses_stroke_numbers_even_if_donors_are_out_of_order(self):
        left, mid, top, right = [box(x, 10, x + 10, 20) for x in (0, 10, 40, 50)]

        def draft(parts, bad, donors):
            return (
                (parts, parts, list(range(4)), donors, {}, [], unary_union(parts)),
                [],
                dict(checks=[dict(reason=i in bad) for i in range(4)]),
            )

        a = draft(
            [left.union(mid), Polygon(), top, right],
            {0, 1},
            [dict(char="甲", source=5, slots=[1, 2, 3, 4])],
        )
        b = draft(
            [left, mid, top.union(right), Polygon()],
            {2, 3},
            [dict(char="乙", source=1, slots=[3, 4]), dict(char="丙", source=8, slots=[1, 2])],
        )
        result, _ = next(merge([a, b]))
        self.assertEqual(result[0], [left, mid, top, right])
        self.assertEqual(
            [(r["char"], r["source"], r["slots"]) for r in result[3]],
            [("甲", 7, [3, 4]), ("丙", 8, [1, 2])],
        )

    def test_expensive_local_repairs_have_the_same_limit_after_merging(self):
        count = LOCAL_REPAIR_LIMIT + 1
        original = [box(i * 10, 0, i * 10 + 6, 20) for i in range(count)]
        result = original, original, [], [], {}, [], unary_union(original)
        rows = [dict(reason="ambiguous", stroke=i + 1, name="竖") for i in range(count)]
        with (
            patch("songti.cut.recovery.attempt", return_value=result),
            patch("songti.cut.recovery.refine", return_value=(result, [])),
            patch("songti.cut.recovery.group_checks", return_value=rows),
            patch("songti.cut.regions.draft_regions.merge", return_value=[(result, [])]),
            patch("songti.cut.regions.region_retry.recover") as retry,
        ):
            self.assertIsNone(search_regions("甲", {}))
            retry.assert_not_called()
