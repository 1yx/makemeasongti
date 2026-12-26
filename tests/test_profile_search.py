import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.files import encode, filename, read, snapshot, write
from tools.profile_search import profile


class SearchTiming(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.log = self.root / "timings.jsonl"
        self.log.touch()
        self.library = self.root / "library"
        table = {"甲": {"tier": 1}, "乙": {"tier": 3}, "丙": {"tier": 0}, "多": {"tier": 2}}
        write(self.library / "catalog.json", dict(characters=table))
        source = snapshot(self.library)
        run = dict(characters="甲乙丙", strategy="adaptive", inputs=source)
        write(self.root / "run.json", run)

    def record(self, char, seconds, winner):
        value = dict(char=char, seconds=seconds, search=winner, missing=winner is None)
        with self.log.open("ab") as stream:
            stream.write(encode(value) + b"\n")

    def test_retried_search_is_visible_even_when_the_first_layout_won(self):
        self.record("甲", 14, None)
        self.record("甲", 9, "fast")
        self.record("乙", 1, "fast")
        self.record("丙", 90, None)
        for char, steps in [("甲", ["fast", "wide"]), ("乙", ["fast"])]:
            trace = dict(search="fast", attempts=[dict(search=s) for s in steps])
            write(self.root / "search" / filename(char), trace)
        with self.log.open("ab") as stream:
            stream.write(b'{"char":')
        r = profile(self.root, self.library)
        self.assertEqual((r["selected"], r["observations"], r["latest"]["count"]), (2, 3, 2))
        self.assertEqual((r["latest"]["median"], r["latest"]["p95"]), (5, 9))
        self.assertEqual(r["slowest_5_percent"]["share"], 90)
        widened = r["routes"][1]
        self.assertEqual((widened["tried"], widened["winner"]), ("fast+wide", "fast"))
        self.assertEqual(widened["share"], 90)
        self.assertEqual(r["slowest"][0]["char"], "甲")
        full = profile(self.root)
        self.assertEqual(full["latest"]["seconds"], 100)
        self.assertEqual(full["routes"][-1]["tried"], "missing")

    def test_incomplete_timing_and_search_logs_do_not_imply_a_successful_fast_run(self):
        self.assertIsNone(profile(self.root)["latest"]["median"])
        self.record("甲", 0, "fast")
        report = profile(self.root)
        self.assertIsNone(report["latest"]["share"])
        self.assertEqual(report["routes"][0]["tried"], "unknown")
        run = read(self.root / "run.json")
        write(self.root / "run.json", dict(run, strategy="fast"))
        self.assertEqual(profile(self.root)["routes"][0]["tried"], "fast")

    def test_rejects_the_wrong_library_and_an_unrelated_character(self):
        write(self.library / "extra.json", {})
        snapshot(self.library)
        with self.assertRaisesRegex(ValueError, "different libraries"):
            profile(self.root, self.library)
        self.record("多", 1, "fast")
        with self.assertRaisesRegex(ValueError, "line 1"):
            profile(self.root)

    def test_invalid_durations_are_not_counted(self):
        self.record("甲", -1, "fast")
        with self.assertRaisesRegex(ValueError, "line 1"):
            profile(self.root)
