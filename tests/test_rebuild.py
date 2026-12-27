"""Small, fully offline reconstruction using an in-memory TrueType fixture."""

import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

from songti.art import assemble, transcribe_glyph
from songti.cli import dispatch, parser
from songti.files import checksum, digest, encode, filename, read, write
from songti.rebuild import OutlinePen, inventory, source_bytes

# Intentional non-codepoint order. The final pair must not be normalized.
CHARS = "𬉼裏裏"
INK = "M 0.0 0.0 L 512.0 0.0 L 512.0 102.4 L 0.0 102.4 L 0.0 0.0 Z"


def tiny_font(path):
    builder = FontBuilder(1000, isTTF=True)
    builder.setupGlyphOrder([".notdef", "bar"])
    builder.setupCharacterMap({ord(c): "bar" for c in CHARS})
    pen = TTGlyphPen(None)
    pen.moveTo((0, 0))
    pen.lineTo((500, 0))
    pen.lineTo((500, 100))
    pen.lineTo((0, 100))
    pen.closePath()
    builder.setupGlyf({".notdef": TTGlyphPen(None).glyph(), "bar": pen.glyph()})
    builder.setupHorizontalMetrics({".notdef": (1000, 0), "bar": (1000, 0)})
    builder.setupHorizontalHeader(ascent=900, descent=-100)
    builder.setupPost()
    builder.save(path)


def description(path):
    return dict(
        url=f"https://raw.githubusercontent.com/example/{path.name}",
        sha256=checksum(path),
        bytes=path.stat().st_size,
    )


class InputTests(unittest.TestCase):
    def test_quadratic_midpoint_and_contour_closure(self):
        pen = OutlinePen({}, 1024)
        pen.moveTo((1, 2))
        pen.qCurveTo((5, 9), (8, 9), (1, 2))
        pen.closePath()
        pen.moveTo((3, 4))
        pen.lineTo((5, 6))
        pen.closePath()
        self.assertEqual(
            pen.path(),
            "M 1.0 2.0 Q 5.0 9.0 6.5 9.0 Q 8.0 9.0 1.0 2.0 M 3.0 4.0 L 5.0 6.0 L 3.0 4.0 Z",
        )

    def test_bad_inventory_does_not_silently_change_character_order(self):
        for rows in ("", "甲,1\n甲,2", "两个,1", "甲,0", "甲,abc", ",9", "甲"):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                inventory(("character,stroke_count\n" + rows).encode())

    def test_download_is_explicit_and_checks_bytes(self):
        source = dict(
            url="https://raw.githubusercontent.com/example/test.csv", sha256=digest(b"ok"), bytes=2
        )
        with patch("songti.rebuild.urlopen", return_value=BytesIO(b"ok extra")):
            with self.assertRaisesRegex(ValueError, "size"):
                source_bytes(source, None)
        with patch("songti.rebuild.urlopen", return_value=BytesIO(b"no")):
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                source_bytes(source, None)
        with patch("songti.rebuild.urlopen", side_effect=TimeoutError()):
            with self.assertRaisesRegex(ValueError, "--files"):
                source_bytes(source, None)
        with self.assertRaisesRegex(ValueError, "GitHub"):
            source_bytes(dict(source, url="file:///untrusted"), None)


class RebuildTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="songti rebuild ")
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.edition = base / "plans"
        self.output = base / "result"
        self.font = base / "tiny.ttf"
        self.csv = base / "list.csv"
        tiny_font(self.font)
        self.csv.write_text(
            "character,stroke_count,comment\n" + "".join(f'{c},2,"x,y"\n' for c in CHARS),
            encoding="utf-8-sig",
        )
        write(
            self.edition / "sources.json",
            dict(font=description(self.font), csv=description(self.csv)),
        )
        self.book = b""
        for char in CHARS:
            glyph = dict(char=char, strokes=[INK], medians=[[[8, 50], [460, 50]]])
            write(self.edition / "plans" / filename(char), transcribe_glyph(INK, glyph))
            self.book += encode(glyph) + b"\n"
        self.origin = dict(glyphs=len(CHARS), strokes=len(CHARS), source=digest(self.book))
        write(self.edition / "origin.json", self.origin)

    def run_build(self, *options):
        command = ["rebuild", str(self.edition), str(self.output), *options]
        return dispatch(parser().parse_args(command))

    def offline(self, *options):
        with patch("songti.rebuild.urlopen", side_effect=AssertionError("unexpected network use")):
            return self.run_build("--files", str(self.font), str(self.csv), *options)

    def test_only_inputs_can_feed_assemble(self):
        self.offline("--inputs-only")
        inputs = self.output / "inputs"
        table = read(inputs / "input.json")
        self.assertEqual("".join(table), CHARS)
        self.assertEqual(table[CHARS[0]], dict(count=2, official=None))
        self.assertFalse((self.output / "drawings").exists())
        self.assertEqual(read(inputs / "font-inputs/2c27c.json")["path"], INK)
        dest = self.output / "example"
        assemble(inputs, self.edition, dest, chars=CHARS[1:])
        self.assertEqual({p.stem for p in (dest / "glyphs").iterdir()}, {"88cf", "f9e7"})

    def test_complete_build_without_a_published_volume(self):
        assets = {description(p)["url"]: p.read_bytes() for p in (self.csv, self.font)}
        with patch(
            "songti.rebuild.urlopen", side_effect=lambda url, timeout: BytesIO(assets[url])
        ) as fetch:
            result = self.run_build("--download")
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(result["graphics"], self.origin["source"])
        self.assertEqual(result["strokes"], len(CHARS))
        self.assertEqual((self.output / "drawings/graphics.txt").read_bytes(), self.book)
        self.assertFalse((self.output / "drawings/evidence.jsonl").exists())
        self.assertNotIn("passed", result)
        self.assertFalse(list(self.output.rglob("progress.json")))

    def test_refuses_corrupt_file_before_parser(self):
        self.font.write_bytes(b"?" * self.font.stat().st_size)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.offline()
        self.assertFalse(self.output.exists())

    def test_mismatched_plan_names_the_character(self):
        plan = self.edition / "plans" / filename(CHARS[-1])
        write(plan, dict(read(plan), ink="bad"))
        with self.assertRaisesRegex(ValueError, CHARS[-1]):
            self.offline("--inputs-only")
        self.assertFalse(self.output.exists())

    def test_rejects_unexpected_drawing_after_assembly(self):
        write(self.edition / "origin.json", dict(self.origin, source="incorrect"))
        with self.assertRaisesRegex(ValueError, "origin.json"):
            self.offline()
        self.assertFalse(self.output.exists())

    def test_interruption_keeps_no_partial_outputs(self):
        with patch("songti.rebuild.assemble", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.offline()
        self.assertFalse(self.output.exists())

    def test_does_not_overwrite_or_fetch_when_output_exists(self):
        self.output.mkdir()
        important = self.output / "keep.txt"
        important.write_text("keep")
        with patch("songti.rebuild.urlopen") as fetch, self.assertRaises(FileExistsError):
            self.run_build("--download")
        fetch.assert_not_called()
        self.assertEqual(important.read_text(), "keep")

    def test_missing_glyph_fails_before_assembly(self):
        self.csv.write_text(
            self.csv.read_text(encoding="utf-8-sig").replace(CHARS[0], "丙"), encoding="utf-8"
        )
        write(
            self.edition / "sources.json",
            dict(font=description(self.font), csv=description(self.csv)),
        )
        with self.assertRaisesRegex(ValueError, "Missing glyph for 丙"):
            self.offline()
        self.assertFalse(self.output.exists())

    def test_offline_and_online_builds_match_recursively(self):
        self.offline()
        original = self.output
        self.output = self.output.with_name("downloaded")
        assets = {description(p)["url"]: p.read_bytes() for p in (self.csv, self.font)}
        with patch("songti.rebuild.urlopen", side_effect=lambda url, timeout: BytesIO(assets[url])):
            self.run_build("--download")

        def contents(folder):
            return {f.relative_to(folder): f.read_bytes() for f in folder.rglob("*") if f.is_file()}

        self.assertEqual(contents(original), contents(self.output))
