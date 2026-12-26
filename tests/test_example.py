"""Exercise the public entry point in a directory with no private assets."""

import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.files import filename, read, write

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


class ExampleTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="songti sample ")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)

    def run_python(self, *args, expected=0):
        done = subprocess.run(
            [sys.executable, *args], capture_output=True, text=True, encoding="utf-8", timeout=120
        )
        self.assertEqual(done.returncode, expected, done.stderr)
        return done

    def songti(self, *args, expected=0):
        return self.run_python("-m", "songti", *args, expected=expected)

    def test_sample_from_empty_directory(self):
        source = self.base / "sample"
        data = self.base / "library"
        out = self.base / "output"
        self.run_python(EXAMPLES / "make_sample.py", source)
        pack = json.loads(self.songti("prepare", source, data).stdout)
        self.assertEqual(pack["seeds"], 3)
        char = "十"
        self.assertNotIn(char, read(data / "templates/index.json"))
        cmd = ["infer", data, out, "--chars", char, "-j", "1"]
        self.assertEqual(json.loads(self.songti(*cmd).stdout)["drafts"], 1)
        saved = out / "glyphs" / filename(char)
        before = saved.read_bytes()
        glyph = read(saved)
        self.assertEqual(glyph["char"], char)
        self.assertEqual(len(glyph["strokes"]), 2)
        row = read(out / "search" / filename(char))
        self.assertNotIn(char, row["donors"])
        self.assertNotIn("passed", row)
        self.assertIn("attempts", row)
        page = self.base / "direction.html"

        def report(*, expected=0):
            return self.run_python(
                EXAMPLES / "measure_sample.py", source, out, "--html", page, expected=expected
            )

        measured = json.loads(report().stdout)
        contents = page.read_text(encoding="utf-8")
        self.assertNotIn("<!--MEASURED_CROSS-->", contents)
        self.assertNotIn("https://", contents)
        self.assertNotIn("http://", contents)
        self.assertNotIn(str(self.base), contents)
        self.assertIn("方向实验", contents)
        report(expected=2)
        self.assertEqual(page.read_text(encoding="utf-8"), contents)
        self.assertEqual(measured["original"], dict(pixels=[0, 0], issues=[]))
        broken = measured["reversed_first"]
        self.assertEqual(broken["pixels"], [0, 0])
        self.assertTrue(any(e[:2] == ["方向与笔类冲突", 1] for e in broken["issues"]))
        self.assertEqual(saved.read_bytes(), before)

        modified = saved.stat().st_mtime_ns
        self.songti(*cmd)
        self.assertEqual(saved.stat().st_mtime_ns, modified)
        self.assertIn(
            "Incompatible output", self.songti(*cmd, "--strategy", "fast", expected=2).stderr
        )
        self.assertIn(
            "Outside the input",
            self.songti("infer", data, self.base / "bad", "--chars", "甲", expected=2).stderr,
        )

    def test_same_ink_and_roles_under_unrelated_identifiers(self):
        source = self.base / "sample"
        data = self.base / "library"
        output = self.base / "proposals"
        self.run_python(EXAMPLES / "make_sample.py", source)
        table, catalog = read(source / "input.json"), read(source / "catalog.json")
        ink = read(source / "font-inputs" / filename("十"))
        # Include both a BMP and a supplementary-plane control. The labels
        # are unrelated to the ink and never appear among the donors.
        chars = "十甲𠮷"
        for label in chars[1:]:
            table[label] = table["十"]
            catalog["models"][label] = catalog["models"]["十"]
            catalog["characters"][label] = dict(
                count=2, sequence=[["横", label, 0], ["竖", label, 1]]
            )
            write(source / "font-inputs" / filename(label), dict(ink, char=label))
        write(source / "input.json", table)
        write(source / "catalog.json", catalog)
        self.songti("prepare", source, data)
        cmd = ["infer", data, output, "--chars", chars, "-j", "2"]
        self.assertEqual(json.loads(self.songti(*cmd).stdout)["drafts"], len(chars))
        template = read(output / "glyphs" / filename(chars[0]))
        for char in chars:
            name = filename(char)
            self.assertEqual(read(output / "glyphs" / name), dict(template, char=char))
            record = read(output / "search" / name)
            self.assertTrue(set(record["donors"]).isdisjoint(chars))
        revised = self.base / "revised"
        self.songti("revise", data, output, revised, "--chars", chars, "-j", "1")
        reference = read(revised / "glyphs" / filename(chars[0]))
        for char in chars:
            self.assertEqual(read(revised / "glyphs" / filename(char)), dict(reference, char=char))

    def test_usage_errors_are_readable(self):
        for argv in [
            ("infer", "data", "out", "--jobs", "0"),
            ("check", self.base / "missing"),
            ("monitor", self.base / "missing", "--port", "65536"),
        ]:
            run = self.songti(*argv, expected=2)
            self.assertIn("songti", run.stderr)
            self.assertNotIn("Traceback", run.stderr)
