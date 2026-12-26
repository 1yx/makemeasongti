"""A single experiment keeps generation, inspection and reporting separate."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from songti.dashboard import status
from songti.files import checksum, digest, encode, filename, read, snapshot, write
from tools import evaluate


class PairedExperiment(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.packs = Path(temp.name) / "inputs"
        self.root = Path(temp.name) / "experiment"
        self.chars = "甲乙丙丁"
        library = self.packs / "library"
        refs = self.packs / "reference"
        for pack in (library, refs):
            write(pack / "input.json", {c: {"count": 1} for c in self.chars})
        write(library / "catalog.json", {"characters": {c: {"tier": 1} for c in self.chars}})
        self.inputs = snapshot(library)
        write(refs / "traces.json", {})
        self.refs = snapshot(refs)

    def fixture(self):
        before, after = self.root / "generic", self.root / "proposals"
        write(
            before / "run.json",
            dict(characters=self.chars, inputs=self.inputs, code="generator", strategy="adaptive"),
        )
        records = {}
        for folder, issues in (
            (before, ["", "direction", "", "missing"]),
            (after, ["order", "", "", "missing"]),
        ):
            proof = self.root / f"qa-{folder.name}"
            rows = {}
            for char, reason in zip(self.chars, issues, strict=True):
                name = filename(char)
                path = folder / "glyphs" / name
                if reason == "missing":
                    sha = None
                else:
                    write(path, dict(char=char, version="same" if char == "丙" else folder.name))
                    sha = checksum(path)
                rows[path.stem] = dict(
                    char=char,
                    sha256=sha,
                    issues=[{"kind": reason}] if reason else [],
                    evidence="measured" if sha else None,
                    strokes=int(bool(sha)),
                )
                if folder == before:
                    records[char] = sha
                    trace = (
                        dict(
                            sha256=sha,
                            search="fast",
                            unresolved=[1] if char != "甲" else [],
                            donors=["example"],
                        )
                        if sha
                        else dict(error="no layout")
                    )
                    write(before / "search" / name, trace)
                else:
                    edit = dict(parent=records[char], sha256=sha) if sha else dict(missing=True)
                    write(after / "edits" / name, edit)
            write(proof / "results.json", rows)
            review = "".join(r["char"] for r in rows.values() if r["issues"])
            write(
                proof / "summary.json",
                dict(
                    total=4,
                    passed=2,
                    flagged=2,
                    review=review,
                    strokes=3,
                    issues={kind: 1 for kind in issues if kind},
                    inspector="same",
                    runtime="same",
                    references=self.refs,
                    results=checksum(proof / "results.json"),
                ),
            )
        write(
            after / "summary.json",
            dict(code="revision", inputs=self.inputs, source=digest(encode(records))),
        )

    def test_no_selection_from_two_competing_audits(self):
        self.fixture()
        report = evaluate.collect(self.packs, self.root)
        self.assertEqual([report[x] for x in ("gained", "lost", "changed")], [1, 1, 2])
        self.assertEqual(report["original"], report["revised"])
        self.assertEqual(report["original"]["missing"], 1)
        self.assertEqual(report["original"]["passed"], 2)
        self.assertEqual(report["search_warnings"]["warning"]["passed"], 1)
        for name in ("original", "revised"):
            self.assertTrue((self.root / "evaluation" / name / "report.md").is_file())
        self.assertFalse((self.root / "volume").exists())
        with self.assertRaises(FileExistsError):
            evaluate.collect(self.packs, self.root)

    def test_wrong_parent_discards_partial_report(self):
        self.fixture()
        path = self.root / "proposals" / "edits" / filename("甲")
        write(path, dict(read(path), parent="different"))
        with self.assertRaisesRegex(ValueError, "parent"):
            evaluate.collect(self.packs, self.root)
        self.assertFalse((self.root / "evaluation").exists())

    def test_never_credit_a_target_used_as_its_own_donor(self):
        self.fixture()
        path = self.root / "generic" / "search" / filename("乙")
        write(path, dict(read(path), donors=["乙"]))
        with self.assertRaisesRegex(ValueError, "search provenance"):
            evaluate.attribution(self.root, self.inputs)

    def test_missing_files_cannot_be_silently_substituted(self):
        self.fixture()
        write(self.root / "proposals" / "glyphs" / filename("丁"), dict(char="丁"))
        with self.assertRaisesRegex(ValueError, "Saved drawing"):
            evaluate.attribution(self.root, self.inputs)

    def test_both_versions_written_before_any_inspection_even_with_no_drafts(self):
        calls = []

        def infer(data, dest, **options):
            calls.append((dest.name, options["chars"]))
            dest.mkdir()
            return dict(drafts=0)

        def revise(data, source, dest, **options):
            self.assertTrue((source / "glyphs").is_dir())
            calls.append((dest.name, options["chars"]))

        def audit(refs, source, dest, **options):
            self.assertEqual(refs, self.packs / "reference")
            self.assertEqual(dest.name, "qa-" + source.name)
            calls.append((dest.name, options["chars"]))

        with (
            patch.object(evaluate, "infer", side_effect=infer),
            patch.object(evaluate, "revise", side_effect=revise),
            patch.object(evaluate, "audit", side_effect=audit),
            patch.object(evaluate, "collect", return_value={}),
        ):
            evaluate.run(self.packs, self.root, chars="乙甲乙", jobs=1, strategy="fast")
            with self.assertRaises(FileExistsError):
                evaluate.run(self.packs, self.root, chars=None, jobs=1, strategy="fast")
        self.assertEqual(
            calls,
            [(name, "乙甲乙") for name in ("generic", "proposals", "qa-generic", "qa-proposals")],
        )
        monitor = status(self.root / "progress.json")
        self.assertFalse(monitor["published"])
        self.assertEqual([s["total"] for lane in monitor["flows"] for s in lane["steps"]], [2] * 6)
