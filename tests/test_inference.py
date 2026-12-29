import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import call, patch

from songti.files import checksum, filename, read, write
from songti.infer import generate, infer_one, resume


def draft(label, warnings=(), fallback=()):
    return {"id": label}, {"unresolved": list(warnings), "fallback": list(fallback)}


class AdaptiveSearch(unittest.TestCase):
    def test_stops_at_clean_layout(self):
        with patch("songti.infer.project_once", return_value=draft("first")) as search:
            glyph, info = infer_one("甲", "adaptive")
            self.assertEqual(glyph, {"id": "first"})
            search.assert_called_once_with("甲", "fast")
            self.assertEqual(info["attempts"], [dict(search="fast", unresolved=0, fallback=0)])

    def test_never_combines_incompatible_projections(self):
        first = draft("a", [1, 2])
        second = draft("b", [3])
        with patch("songti.infer.project_once", side_effect=[first, second]) as search:
            glyph, trace = infer_one("乙", "adaptive")
        self.assertEqual(search.call_args_list, [call("乙", "fast"), call("乙", "wide")])
        self.assertEqual(glyph, second[0])
        self.assertEqual(trace["unresolved"], [3])

    def test_ties_are_stable_and_a_failed_retry_keeps_the_first_draft(self):
        first = draft("a", [1])
        for second in [draft("b", [2]), ValueError("layout failed")]:
            with patch("songti.infer.project_once", side_effect=[first, second]):
                glyph, _ = infer_one("甲", "adaptive")
                self.assertEqual(glyph, first[0])

    def test_retry_a_split_turn_only_on_the_best_unresolved_layout(self):
        good = draft("fixed")
        original = draft("original", [2, 3])
        original[1]["split_turns"] = [(1, 3)]
        fallback = draft("fitted", [], [1])
        for last, expected in [
            (good, good),
            (draft("partial", [3]), original),
            (fallback, fallback),
            (ValueError(), original),
        ]:
            with (
                self.subTest(last=last),
                patch(
                    "songti.infer.project_once", side_effect=[original, draft("wide", [2, 3]), last]
                ),
            ):
                glyph, trace = infer_one("甲", "adaptive")
                self.assertEqual(glyph, expected[0])
                self.assertEqual(trace["attempts"][0]["split_turns"], [(1, 3)])
                self.assertEqual([p["search"] for p in trace["attempts"]], ["fast", "wide", "deep"])
        with patch(
            "songti.infer.project_once", side_effect=[original, draft("better", [1])]
        ) as search:
            glyph, _ = infer_one("乙", "adaptive")
            self.assertEqual(glyph["id"], "better")
            self.assertEqual(search.call_count, 2)

    def test_deep_search_is_a_last_resort_and_programming_errors_escape(self):
        with patch(
            "songti.infer.project_once", side_effect=[ValueError(), ValueError(), draft("c")]
        ):
            glyph, info = infer_one("甲", "adaptive")
            self.assertEqual(glyph, {"id": "c"})
            self.assertEqual([t["search"] for t in info["attempts"]], ["fast", "wide", "deep"])
        with patch("songti.infer.project_once", side_effect=RuntimeError("worker failed")):
            with self.assertRaises(RuntimeError):
                infer_one("甲", "adaptive")
        with patch("songti.infer.project_once", side_effect=ValueError("empty")):
            with self.assertRaisesRegex(ValueError, "All projections failed"):
                infer_one("甲", "adaptive")


class ResumeTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name) / "drawings"
        self.setup = dict(characters="乙甲", strategy="fast", code="first", inputs="source")
        self.assertEqual(resume(self.out, self.setup), {})

    def test_binds_both_inputs_and_implementation_to_selection(self):
        for key, other in (
            ("code", "other"),
            ("inputs", "new"),
            ("characters", "甲"),
            ("strategy", "wide"),
        ):
            with self.assertRaises(ValueError):
                resume(self.out, {**self.setup, key: other})

    def test_resume_keeps_only_current_complete_files(self):
        name = filename("甲")
        art = self.out / "glyphs" / name
        write(art, {"x": 2})
        signature = dict(sha256=checksum(art))
        write(self.out / "search" / name, signature)
        self.assertEqual(resume(self.out, self.setup), {"甲": signature})
        write(art, {"x": 3})
        before = checksum(art)
        self.assertEqual(resume(self.out, self.setup), {})
        self.assertEqual(read(self.out / "unpaired" / before / name), {"x": 3})
        with patch("songti.infer.infer_one", side_effect=ValueError("missing")):
            _, row = generate("甲", self.out, "fast")
        self.assertIn("error", row)
        self.assertFalse(art.exists())
        self.assertEqual(resume(self.out, self.setup), {})
