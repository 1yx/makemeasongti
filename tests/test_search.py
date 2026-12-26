import unittest
from types import SimpleNamespace
from unittest.mock import patch

from shapely.geometry import Polygon, box

from songti.cut import split
from songti.cut.retrieval.transfer import lookup, spatial_sample, strict_operands


def candidate(*, missing=False, issue=False):
    part = box(0, 0, 100, 20)
    geometry = ([Polygon() if missing else part], [part], [], [], {}, [], part)
    rows = [dict(name="横", stroke=1, reason="未解决" if issue or missing else "")]
    return geometry, [], dict(checks=rows, passed=not (missing or issue))


class SearchState(unittest.TestCase):
    def test_modes_restore_the_caller_context_on_error(self):
        search = split._Search("一", "wide")
        previous = (lookup.get(), spatial_sample.get(), strict_operands.get())
        for mode, expected in [
            ("p0", ("order", previous[1], ("example",))),
            ("spatial", ("spatial", "track", previous[2])),
            ("spatial-spread", ("spatial", "spread", previous[2])),
        ]:

            def fail(_, mode=mode, expected=expected):
                self.assertEqual(
                    (lookup.get(), spatial_sample.get(), strict_operands.get()), expected
                )
                if mode == "spatial":
                    spatial_sample.set("sampled")
                raise ValueError("failed")

            with patch.object(split, "solve", side_effect=fail), self.assertRaises(ValueError):
                search._solve(mode, ("example",))
            self.assertEqual((lookup.get(), spatial_sample.get(), strict_operands.get()), previous)
        self.assertTrue(search.sampled)

    def test_component_mode_only_fills_missing_slots(self):
        for missing in (False, True):
            search = split._Search("一", "wide")
            first = candidate(missing=missing, issue=True)
            with (
                patch.object(split, "prepare", return_value=[]),
                patch.object(split, "solve", return_value=first),
            ):
                self.assertIs(search.layouts(), first)
            modes = [e["mode"] for e in search.history]
            self.assertEqual("component" in modes, missing)
            self.assertEqual(len(search.retries), 3)
            self.assertEqual(len(search.drafts), 4 + int(missing))

    def test_fallback_reaches_final_draft_selection_with_warnings_intact(self):
        search = split._Search("一", "deep")
        original = candidate(missing=True)
        replacement = candidate(issue=True)
        search.drafts.append(original)
        with (
            patch.object(
                split, "active_library", return_value=SimpleNamespace(outline=True, banks=True)
            ),
            patch.object(split, "final_recovery", return_value=original),
            patch.object(split, "spatial_recovery", return_value=None),
            patch.object(split, "projection_retry", return_value=None),
            patch.object(split, "face_retry", return_value=None),
            patch.object(split, "overlap_retry", return_value=None),
            patch.object(split, "bridge_retry", return_value=None),
            patch.object(split, "search_regions", return_value=replacement) as regions,
            patch.object(split, "detached_retry", return_value=None) as isolated,
            patch.object(split, "native_retry", return_value=None) as native,
            patch.object(split, "anchored_retry", return_value=None),
        ):
            self.assertIs(search.recover(original), replacement)
            regions.assert_called_once_with("一", original[2], keep_draft=True)
            isolated.assert_called_once_with("一")
            native.assert_called_once_with("一")
        self.assertFalse(replacement[2]["passed"])

    def test_coherent_layout_is_not_overwritten_by_a_flagged_retry(self):
        result = candidate()
        search = split._Search("一", "deep")
        search.drafts.append(candidate(issue=True))
        with (
            patch.object(split, "final_recovery", return_value=result),
            patch.object(split, "search_regions") as regions,
        ):
            self.assertIs(search.recover(result), result)
            regions.assert_not_called()

    def test_fast_skips_more_expensive_attempts_after_a_draft(self):
        with (
            patch.object(split, "prepare", return_value=[]),
            patch.object(split, "solve", return_value=candidate(issue=True)) as solve,
        ):
            search = split._Search("一", "fast")
            self.assertFalse(search.layouts()[2]["passed"])
            solve.assert_called_once()
            self.assertEqual(search.history, [{"mode": "order", "failed": [1]}])
