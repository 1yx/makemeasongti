import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.files import checksum, read, snapshot, write
from songti.statistics import summarize


class CoverageTables(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.data = root / "library"
        self.ref = root / "reference"
        self.audit = root / "audit"
        self.output = root / "report"
        entries = {"甲": 1, "乙": 1, "丙": 3, "丁": 0}
        table = {c: dict(count=1, official=None) for c in entries}
        for pack in (self.data, self.ref):
            write(pack / "input.json", table)
        all_entries = {**entries, "戊": 0}
        write(
            self.data / "catalog.json",
            dict(characters={k: dict(tier=v) for k, v in all_entries.items()}),
        )
        snapshot(self.data)
        write(
            self.ref / "traces.json",
            {"甲": ["Primary/id1"], "乙": ["Primary/id2"], "丙": ["Alternate/id3"]},
        )
        version = snapshot(self.ref)
        rows = {}
        for c in "甲乙丁":
            issues = {"甲": [], "乙": [dict(kind="缺稿")], "丁": [dict(kind="方向")] * 2}[c]
            rows[f"{ord(c):x}"] = dict(
                char=c,
                issues=issues,
                strokes=int(c != "乙"),
                evidence="record" if c != "乙" else None,
                sha256="drawing" if c != "乙" else None,
                trajectory="substitute",
            )
        write(self.audit / "results.json", rows)
        write(
            self.audit / "summary.json",
            dict(
                total=3,
                passed=1,
                flagged=2,
                review="乙丁",
                strokes=2,
                issues={"缺稿": 1, "方向": 1},
                inspector="test",
                references=version,
                results=checksum(self.audit / "results.json"),
            ),
        )

    def report(self):
        return summarize(self.data, self.ref, self.audit, self.output)

    def test_only_audited_characters_count_including_missing_drawings(self):
        result = self.report()
        self.assertEqual(result["inventory"], 4)
        self.assertEqual(
            result["overall"],
            dict(total=3, strokes=2, passed=1, review=1, missing=1, percent=33.333),
        )
        self.assertEqual(result["issues"]["方向"], 1)
        self.assertEqual(result["tiers"]["0"]["total"], 1)
        self.assertNotIn("3", result["tiers"])
        self.assertEqual(result["sources"]["Primary"], result["tiers"]["1"])
        self.assertEqual(result["sources"]["supplementary"]["total"], 1)
        self.assertNotIn("substitute", result["sources"])
        self.assertEqual(read(self.output / "summary.json"), result)
        text = (self.output / "report.md").read_text()
        self.assertIn("|一级|2|1|1|0|1|50.00%|", text)
        self.assertIn("|合计|3|2|1|1|1|33.33%|", text)
        with self.assertRaises(FileExistsError):
            self.report()

    def test_other_reference_version_rejected(self):
        write(self.ref / "traces.json", {})
        snapshot(self.ref)
        with self.assertRaisesRegex(ValueError, "Reference pack"):
            self.report()
        self.assertFalse(self.output.exists())

    def test_row_counts_must_match_the_recorded_issues(self):
        path = self.audit / "summary.json"
        write(path, dict(read(path), issues={"方向": 2, "缺稿": 1}))
        with self.assertRaisesRegex(ValueError, "totals"):
            self.report()

    def test_same_inventory_in_a_different_order_is_rejected(self):
        path = self.data / "input.json"
        write(path, dict(reversed(list(read(path).items()))))
        snapshot(self.data)
        with self.assertRaisesRegex(ValueError, "inventories"):
            self.report()
