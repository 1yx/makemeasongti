import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.art import Font, assemble, draw, transcribe, transcribe_glyph
from songti.batch import check_glyph, select
from songti.files import encode, filename, new_directory, read, snapshot, verify_snapshot, write
from songti.paths import validate_path

INK = "M 1.0 2.0 L 200.0 2.0 Q 221.125 10.5 200 30 L 1 30 Z"
TRACK = [[3, 10.5], [198, 10.5]]


def artwork(char="一"):
    return dict(
        char=char, strokes=["M 1 2 L 200 2 Q 221.125 10.5 200 30 L 2 29 Z"], medians=[TRACK]
    )


class PenPlanTests(unittest.TestCase):
    def test_exact_round_trip_preserves_decimal_spelling_and_cut_points(self):
        g = artwork()
        plan = transcribe_glyph(INK, g)
        self.assertEqual(plan["pens"][0]["boundary"], "M @0c L @1c Q @2 @3 L 2 29 Z")
        self.assertEqual(encode(draw(INK, plan)), encode(g))

    def test_edits_are_materialized_without_deciding_quality(self):
        plan = transcribe_glyph(INK, artwork())
        plan["pens"][0]["track"] = TRACK[::-1]
        result = draw(INK, plan)
        self.assertEqual(result["medians"], [TRACK[::-1]])
        self.assertEqual(set(result), {"char", "medians", "strokes"})

    def test_relabeling_cannot_change_the_plan(self):
        a = transcribe_glyph(INK, artwork("甲"))
        b = transcribe_glyph(INK, artwork("乙"))
        self.assertEqual(a["pens"], b["pens"])
        self.assertEqual(draw(INK, a)["strokes"], draw(INK, b)["strokes"])

    def test_reject_stale_and_out_of_range_anchors(self):
        plan = transcribe_glyph(INK, artwork())
        with self.assertRaisesRegex(ValueError, "changed"):
            draw(INK.replace("221", "222"), plan)
        with self.assertRaisesRegex(ValueError, "anchor"):
            Font.parse(INK).expand("M @0 L @100 Z")
        with self.assertRaises(ValueError):
            draw(INK, dict(plan, accepted=True))

    def test_path_dialect(self):
        validate_path("M 0 0 L 2 3 C 1 4 2 6 1 2 Z Z M 1 2 L 2 4")
        for bad in (
            "",
            "Z",
            "M 0 1",
            "M 1 2 T 2 3 Z",
            "M 0 0 L 0 1e999 Z",
            "M 0 0 Q 0 0 0 Z",
            "M 0 0 L 1 @2 Z",
            "L 0 0",
            "M 0 0 Z",
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                validate_path(bad)

    def test_invalid_wire_payloads(self):
        g = artwork()
        for invalid in (
            dict(g, char="乙"),
            dict(g, strokes=[]),
            dict(g, medians=[[]]),
            dict(g, medians=[[[False, 3], [3, 4]]]),
            dict(g, medians=[[[float("nan"), 1], [0, 0]]]),
            dict(g, approved=True),
        ):
            with self.assertRaises(ValueError):
                check_glyph(invalid, "一", 1)


class FilesTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_selection_is_set_based_and_inventory_ordered(self):
        keys = {"丙": 1, "甲": 1, "乙": 1}
        self.assertEqual(select(keys, "乙丙乙"), ["丙", "乙"])
        for invalid in ["甲戊", ""]:
            with self.assertRaises(ValueError):
                select(keys, invalid)

    def test_compatibility_ideographs_remain_distinct(self):
        self.assertNotEqual(filename("裏"), filename("裏"))
        for invalid in ("", "二字", "\ud800"):
            with self.assertRaises(ValueError):
                filename(invalid)

    def test_transcribe_assemble_at_an_arbitrary_path(self):
        chars = "裏裏"
        write(self.root / "input.json", {c: {} for c in chars})
        for c in chars:
            write(self.root / "font-inputs" / filename(c), dict(char=c, path=INK))
        book = self.root / "source.jsonl"
        book.write_bytes(b"".join(encode(artwork(c)) + b"\n" for c in chars))
        plans = self.root / "editable plans"
        transcribe(self.root, book, plans)
        dest = self.root / "volume"
        assemble(self.root, plans, dest)
        replay = b"".join((dest / "glyphs" / filename(c)).read_bytes() for c in chars)
        self.assertEqual(replay, book.read_bytes())
        with self.assertRaises(FileExistsError):
            assemble(self.root, plans, dest)
        self.assertEqual(read(dest / "summary.json")["glyphs"], 2)

    def test_directory_creation_rolls_back_on_exception(self):
        folder = self.root / "new"
        with self.assertRaises(RuntimeError), new_directory(folder) as stage:
            write(stage / "test", {})
            raise RuntimeError("abort")
        self.assertFalse(folder.exists())
        self.assertFalse(list(self.root.iterdir()))

    def test_reference_edits_and_extra_files_invalidate_snapshot(self):
        target = self.root / "a.json"
        write(target, {"value": 1})
        expected = snapshot(self.root)
        self.assertEqual(verify_snapshot(self.root), expected)
        write(target, {"value": 2})
        with self.assertRaises(ValueError):
            verify_snapshot(self.root)
        snapshot(self.root)
        write(self.root / "extra.json", {})
        with self.assertRaises(ValueError):
            verify_snapshot(self.root)
        snapshot(self.root)
        target.unlink()
        with self.assertRaises(ValueError):
            verify_snapshot(self.root)
