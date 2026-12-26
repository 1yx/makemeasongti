"""A release is recoverable without reference data or the live production tree."""
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from bench.book.archive import MEMBERS, digest, pack, restore, validate


class Archive(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.folder = self.base / "frozen"
        (self.folder / "glyphs").mkdir(parents=True)
        chars = "裏裏𬭚"
        graphics, evidence = b"", b""
        index, catalogue = {}, {}

        def encoded(obj):
            return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()

        for n, k in enumerate(chars):
            line = encoded(dict(char=k, strokes=["M 0 0 L 100 0 L 100 32 Z"],
                                medians=[[[10, 1], [80, 2]]])) + b"\n"
            graphics += line
            version = line if n % 2 else line[:-1]
            target = self.folder / "glyphs" / f"{ord(k):x}.json"
            target.write_bytes(version)
            catalogue[k] = dict(seq="1")
            index[k] = dict(sha256=digest(version), seq="1", count=1,
                            status="已通过", codepoint=target.stem)
            checks = dict(sha256=digest(version), version="one", issues=[],
                          norm=dict(code="1"), points=1)
            evidence += encoded(dict(char=k, status="已通过", checks=checks)) + b"\n"
        summary = dict(state="已通过", total=3, strokes=3, counts={"已通过": 3},
                       version="one", file_sha256=digest(graphics),
                       proof_sha256=digest(evidence), issues={})
        files = {"characters.txt": chars.encode(), "graphics.txt": graphics,
                 "evidence.jsonl": evidence, "index.json": encoded(index),
                 "catalogue.json": encoded(catalogue), "summary.json": encoded(summary),
                 "evaluation.json": encoded(dict(version="one"))}
        for name in MEMBERS:
            (self.folder / name).write_bytes(files.get(name, b""))

    def test_round_trip_preserves_newlines_and_codepoints(self):
        first, second = self.base / "a.zip", self.base / "b.zip"
        dest = self.base / "out"
        with redirect_stdout(StringIO()):
            pack(self.folder, first)
            pack(self.folder, second)
            self.assertEqual(first.read_bytes(), second.read_bytes())
            restore(first, dest)
        for f in self.folder.rglob("*"):
            if f.is_file():
                self.assertEqual(f.read_bytes(), (dest / f.relative_to(self.folder)).read_bytes())
        with self.assertRaises(ValueError):
            restore(first, dest)
        with self.assertRaises(ValueError):
            pack(self.folder, first)

    def test_incomplete_or_stale_rows_are_not_released(self):
        for name in ("graphics.txt", "evidence.jsonl", "characters.txt", "glyphs/f9e7.json"):
            path = self.folder / name
            original = path.read_bytes()
            with self.subTest(name=name), self.assertRaises(ValueError):
                path.write_bytes(original[:-5])
                validate(self.folder)
            path.write_bytes(original)
