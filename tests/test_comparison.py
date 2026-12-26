import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.comparison import compare
from songti.files import checksum, read, write


class PairedAudits(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def fixture(self, name, states, *, runtime="browser"):
        folder = self.root / name
        rows, pending = {}, []
        for char, tag in states.items():
            key = f"{ord(char):x}"
            mark = tag != "ok"
            if mark:
                pending.append(char)
            rows[key] = dict(
                char=char,
                sha256=None if tag == "absent" else tag,
                issues=[dict(kind=tag, strokes=[1])] if mark else [],
                evidence=None if mark else "proof",
            )
        write(folder / "results.json", rows)
        write(
            folder / "summary.json",
            dict(
                total=len(states),
                passed=len(states) - len(pending),
                review="".join(pending),
                flagged=len(pending),
                results=checksum(folder / "results.json"),
                inspector="version",
                references="sources",
                runtime=runtime,
            ),
        )
        return folder

    def test_count_gains_and_regressions_even_with_no_net_gain(self):
        a = self.fixture("a", {"甲": "ok", "乙": "bad", "丙": "absent", "丁": "ok"})
        b = self.fixture("b", {"甲": "bad", "乙": "ok", "丙": "bad", "丁": "ok"})
        out = self.root / "diff"
        report = compare(a, b, out)
        self.assertEqual(read(out / "summary.json"), report)
        self.assertEqual(report["changed"], 3)
        self.assertEqual((report["gained"], report["lost"]), (1, 1))
        self.assertEqual(report["transitions"]["missing"]["review"], 1)
        self.assertEqual(report["before"], dict(passed=2, review=1, missing=1))
        lines = (out / "changes.jsonl").read_bytes().splitlines()
        self.assertEqual([json.loads(line)["char"] for line in lines], list("甲乙丙"))
        self.assertIsNone(json.loads(lines[2])["findings"])
        self.assertEqual(report["findings"], dict(added=1, removed=1, with_additions=1))
        with self.assertRaises(FileExistsError):
            compare(a, b, out)

    def test_pen_regressions_are_visible_on_a_character_that_remains_pending(self):
        def sample(version, issues):
            folder = self.fixture(version, {"甲": version})
            result = folder / "results.json"
            rows = read(result)
            rows[f"{ord('甲'):x}"]["issues"] = issues
            write(result, rows)
            summary = folder / "summary.json"
            write(summary, dict(read(summary), results=checksum(result)))
            return folder

        bend = dict(kind="bend", affected=2, strokes=[2, 3], geometry={"at": [102, 171]})
        adjacent = dict(kind="bend", affected=3, strokes=[2, 3], geometry={"at": [102, 171]})
        neighbor_fixed = dict(bend, strokes=[2])
        shifted = dict(bend, geometry={"at": [83, 192]})
        crossing = dict(kind="overlap", strokes=[4, 7])
        a = sample("previous", [bend, adjacent, crossing])
        b = sample("updated", [neighbor_fixed, shifted, crossing, crossing])
        folder = self.root / "compared"
        summary = compare(a, b, folder)
        self.assertEqual(summary["transitions"]["review"]["review"], 1)
        self.assertEqual(summary["lost"], 0)
        self.assertEqual(summary["findings"], dict(added=2, removed=1, with_additions=1))
        changes = json.loads((folder / "changes.jsonl").read_bytes())
        self.assertEqual(changes["findings"], dict(added=[shifted, crossing], removed=[adjacent]))

    def test_refuse_incompatible_or_corrupt_audits(self):
        a = self.fixture("a", {"甲": "ok", "乙": "bad"})
        b = self.fixture("b", {"乙": "bad", "甲": "ok"})
        c = self.fixture("c", {"甲": "ok", "乙": "bad"}, runtime="other")
        d = self.fixture("d", {"甲": "ok", "乙": "bad"})
        write(d / "results.json", {})
        for other in [b, c, d]:
            with self.subTest(other=other), self.assertRaises(ValueError):
                compare(a, other)

    def test_same_drawing_must_have_consistent_evidence(self):
        a = self.fixture("a", {"甲": "ok"})
        b = self.fixture("b", {"甲": "ok"})
        self.assertEqual(compare(a, b)["changed"], 0)
        result = b / "results.json"
        rows = read(result)
        rows[f"{ord('甲'):x}"]["evidence"] = "changed"
        write(result, rows)
        write(b / "summary.json", dict(read(b / "summary.json"), results=checksum(result)))
        with self.assertRaisesRegex(ValueError, "same bytes"):
            compare(a, b)
