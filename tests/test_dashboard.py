import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.dashboard import asset, stage
from songti.files import new_directory, write


class LiveProgress(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.work = self.root / "work"
        self.report = self.work / "progress.json"
        self.summary = self.work / "summary.json"

    def test_atomic_assembly_can_be_seen_before_commit(self):
        with new_directory(self.work) as tmp:
            write(tmp / "progress.json", dict(task="assemble", done=1, total=2, last="甲"))
            active = stage(self.work, "assemble", 2)
            self.assertFalse(self.work.exists())
            self.assertEqual(active["done"], 1)
            self.assertEqual(active["last"], "甲")
            self.assertFalse(active["finalized"])
            write(tmp / "progress.json", dict(task="assemble", done=2, total=2))
            write(tmp / "summary.json", dict(glyphs=2))
        self.assertTrue(stage(self.work, "assemble", 2)["finalized"])

    def test_browser_and_inspector_totals_account_for_withheld_inputs(self):
        self.assertEqual(stage(self.work, "inspect", 10)["done"], 0)
        write(self.report, dict(task="browser", done=2, total=8, last="甲"))
        self.assertFalse(stage(self.work, "browser", 10)["finalized"])
        write(self.report, dict(task="inspect", done=4, total=8, flagged=1))
        browser = stage(self.work, "browser", 10)
        self.assertTrue(browser["finalized"])
        self.assertEqual(browser["done"], 8)
        self.assertEqual(stage(self.work, "inspect", 10)["flagged"], 1)
        write(self.report, dict(task="inspect", done=8, total=8, flagged=1))
        write(self.summary, dict(total=10, flagged=3, runtime={"version": "v"}))
        inspect = stage(self.work, "inspect", 10)
        self.assertEqual((inspect["done"], inspect["flagged"]), (10, 3))
        self.assertTrue(inspect["finalized"])
        self.assertEqual(stage(self.work, "browser", 10)["total"], 8)

    def test_all_drawings_missing_does_not_show_a_fake_browser_pass(self):
        write(self.summary, dict(total=8, flagged=8, runtime=None))
        self.assertEqual(stage(self.work, "browser", 8)["total"], 0)
        self.assertTrue(stage(self.work, "inspect", 8)["finalized"])
        self.assertEqual(stage(self.work, "inspect", 8)["flagged"], 8)

    def test_monitor_serves_published_assets_only(self):
        config = self.root / "watch.json"
        write(config, dict(volume="work", flows=[], title="Watch"))
        write(self.work / "glyphs/41.json", {"char": "A"})
        with self.assertRaises(FileNotFoundError):
            asset(config, "/book/glyphs/41.json")
        write(self.work / "checksums.json", {})
        self.assertIn(b'"char"', asset(config, "/book/glyphs/41.json")[1])
        (self.work / "glyphs/42.json").symlink_to(config)
        for path in (
            "/book/../watch.json",
            "/book/glyphs/../watch.json",
            "/book/glyphs/42.json",
            "/book/checksums.json",
            "/book/graphics.txt",
        ):
            with self.subTest(path=path), self.assertRaises(FileNotFoundError):
                asset(config, path)
