"""Synthetic orchestration tests. No project artwork, font, pool or QA data is read."""
from functools import partial
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from bench.book.overlap import run
import reference_rounds as ref


def put(file, content):
    file.parent.mkdir(parents=True, exist_ok=True)
    if not isinstance(content, str):
        content = json.dumps(content, ensure_ascii=False)
    file.write_text(content, encoding="utf-8")


class Overlap(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(temp.cleanup)
        self.repo = Path(temp.name)
        self.root = self.repo / "checkout"
        self.work = self.repo / "run area"
        self.chars = self.repo / "keys.txt"
        self.data = self.root / "data"
        self.calls = []
        put(self.chars, "\ufeff一 𠀀\n十\n")
        (self.root / "engine").mkdir(parents=True)
        put(self.root / "vendor/makemeahanzi/graphics.txt", "synthetic fixture")
        put(self.data / "font-inputs/4e00.json", dict(char="一", path="fixture-1"))
        put(self.data / "font-inputs/5341.json", dict(char="十", path="fixture-2"))
        self.classifier = self.repo / "classifier.ts"
        self.packed = self.repo / "repertoire.deflate"
        put(self.classifier, "const 默认分类器 = {\n  横: 1,\n};\n")
        put(self.packed, "fixture")
        source = dict(sha256=run.digest(self.packed), classifier_sha256=run.digest(self.classifier))
        core = {k: dict(code="1", sequence=[["横"]], count=1) for k in "一十"}
        put(self.data / "catalog.json", dict(characters=core, models={}, source=source))
        put(self.repo / "app/lib/repertoire.mjs", """
export class Repertoire {
  db = new Map();
  closure(k) { this.db.set(k, {name:"synthetic"}); return [k]; }
  selected() { return [0, {type:"basic_component",
    strokes:[{feature:"横", start:[0,0], curveList:[{command:"h",parameterList:[1]}]}]}]; }
  expand(k) { return [["横",k,0]]; }
}
""")
        put(self.repo / "app/lib/font-extract.mjs", """
export function loadFonts() { return []; }
export function extractGlyph(_, char) { return {char, path:"generated-fixture"}; }
""")
        (self.root / "geometry").mkdir()
        for file in ("skeleton.mjs", "shared.mjs"):
            shutil.copyfile(run.ROOT / "geometry" / file, self.root / "geometry" / file)

    def prepare(self, expected=3, success=True):
        proc = subprocess.run([
            "node", Path(__file__).with_name("prepare.mjs"), "--root", self.root,
            "--work", self.work, "--repo", self.repo, "--chars", self.chars,
            "--classifier", self.classifier, "--repertoire", self.packed,
            "--expected", str(expected),
        ], cwd=self.repo, capture_output=True, text=True)
        self.assertEqual(proc.returncode == 0, success, proc.stderr)
        if not success:
            self.assertFalse(self.work.exists())
            return proc.stderr
        return json.loads(proc.stdout)

    def fake_generation(self, keys, folder, jobs, excluded, *, frozen, strict):
        self.assertTrue(strict)
        self.assertEqual(excluded, "")
        self.assertGreater(jobs, 0)
        catalog = run.read(Path("data/catalog.json"))["characters"]
        self.assertEqual("𠀀" in catalog, frozen.name == "extra")
        self.assertTrue(set(keys) <= set(catalog))
        self.calls.append((frozen.name, keys))
        for k in keys:
            info = folder / "detail"
            if k == "十":
                put(info / (k + ".json"), dict(outline_gate=dict(passed=False),
                                              review_outlines=["fixture"]))
                continue
            put(info / (k + ".json"), dict(outline_gate=dict(passed=True, checks=[{}]),
                                          names=["横"], matches=[]))
            source = folder / "glyphs" / (k + ".json")
            put(source, dict(char=k, strokes=["fixture"], medians=[[]]))
            put(info / (k + "-qa.json"), dict(
                verdict=dict(glyph_sha256=run.digest(source), verdict="needs_review"),
                shape_checks=[{}], ownership_checks={}, quad_checks={}))

    def generate(self, group="both", size=1):
        # Exercise real source discovery, load_candidate and batch stamps.
        with patch.object(ref, "root", self.root), patch.object(ref, "policy", return_value={}), \
                patch.object(ref, "TemporaryDirectory", partial(TemporaryDirectory, dir=self.repo)), \
                patch.object(ref, "build_base"), patch.object(ref, "generate", self.fake_generation), \
                patch.dict(os.environ), patch.object(run.sys, "path", run.sys.path.copy()):
            run.build(self.root, self.work, 3, group, 1, size)
        return run.read(self.work / "report/summary.json")

    def test_split_resume_and_source_compatibility(self):
        self.assertEqual(self.prepare(), dict(total=3, core=2, extra=1))
        sources = ref.sources(self.work)
        self.assertEqual("".join(sources), "一十𠀀")
        self.assertFalse((self.data / "font-inputs/20000.json").exists())
        extended = self.work / "extended/data"
        self.assertTrue((extended / "font-inputs/20000.json").is_file())
        self.assertEqual(run.read(extended / "catalog.json")["characters"]["𠀀"]["code"], "1")
        self.assertFalse(self.generate("core")["done"])
        self.assertTrue(self.generate("extra")["done"])
        self.assertEqual(self.generate()["counts"], {"切分待复核": 1, "已成稿待独立检查": 2})
        self.assertEqual(self.calls, [("core", "一"), ("core", "十"), ("extra", "𠀀")])
        self.assertEqual(set(ref.snapshot(sources)), set("一十𠀀"))
        with self.assertRaisesRegex(ValueError, "batch size"):
            self.generate(size=2)
        put(self.work / "core/detail/十.json", dict(outline_gate=dict(passed=False),
                                                  review_outlines=["changed"]))
        with self.assertRaisesRegex(ValueError, "batch changed"):
            self.generate()

    def test_failure_is_not_a_checkpoint(self):
        self.prepare()
        with patch.object(self, "fake_generation", side_effect=RuntimeError("stopped")):
            with self.assertRaisesRegex(RuntimeError, "stopped"):
                self.generate()
        self.assertFalse((self.work / "core/batch0001").exists())
        self.assertFalse(run.read(self.work / "report/summary.json")["done"])
        self.assertTrue(self.generate()["done"])

    def test_input_integrity(self):
        self.prepare()
        put(self.data / "font-inputs/4e00.json", {"path": "modified-fixture"})
        with self.assertRaisesRegex(ValueError, "Source ink changed"):
            self.generate()
        self.assertFalse(self.calls)

    def test_missing_qa_stays_pending(self):
        self.prepare()
        original = self.fake_generation

        def incomplete(keys, folder, *args, **kwargs):
            original(keys, folder, *args, **kwargs)
            (folder / "detail" / (keys[0] + "-qa.json")).unlink()

        with patch.object(self, "fake_generation", incomplete):
            with self.assertRaises(FileNotFoundError):
                self.generate()
        self.assertFalse((self.work / "core/batch0001").exists())
        self.assertFalse(run.read(self.work / "report/summary.json")["done"])

    def test_no_partial_prep(self):
        self.assertIn("Expected 7917", self.prepare(expected=7917, success=False))
        put(self.chars, "一一𠀀")
        self.assertIn("Duplicate", self.prepare(success=False))
        put(self.chars, "一十𠀀")
        put(self.packed, "modified")
        self.assertIn("Structure inputs changed", self.prepare(success=False))

    def test_already_supported_inputs(self):
        put(self.chars, "十 一")
        self.classifier.unlink()
        self.assertEqual(self.prepare(2), dict(total=2, core=2, extra=0))
        self.assertEqual(run.check_inputs(self.root, self.work, 2), dict(core="十一", extra=""))


if __name__ == "__main__":
    unittest.main()
