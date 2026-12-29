"""Round-trip tests for the public SVG record, using synthetic ink only."""

import json
from contextlib import redirect_stderr
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from songti.centerline_check import check_centerlines, measure
from songti.centerline_export import export_centerlines, fit_stroke
from songti.files import checksum, encode, filename, read, write

RECT = "M 0 0 L 100 0 L 100 40 L 0 40 Z"
CHORD = [[10, 20], [50, 20], [90, 20]]
ARC = [[10, 15], [30, 18], [50, 19], [70, 18], [90, 15]]


class CheckTests(TestCase):
    def test_only_one_open_path_is_valid(self):
        for path in (
            "M 10 20 L 90 20 Z",
            "M 10 20 L 50 20 M 50 20 L 90 20",
            "M 10 20 C nan 2 6 8 90 20",
            "M 10 20 L 10 20",
            [],
        ):
            with self.subTest(path=path), self.assertRaises(ValueError):
                measure(path, CHORD, RECT)

    def test_direction_detours_and_retracing_are_detected(self):
        for path, problem in [
            ("M 90 20 L 10 20", "endpoints"),
            ("M 10 20 Q 50 35 90 20", "trajectory"),
            ("M 10 20 L 51 20 L 50 20 L 90 20", "self-intersection"),
            ("M 10 20 C 40 60 60 60 90 20", "outside"),
        ]:
            with self.subTest(problem=problem):
                self.assertIn(problem, measure(path, CHORD, RECT)[1])

    def test_ink_with_a_hole_does_not_cover_an_interpolated_chord(self):
        ring = RECT + " M 48 15 L 52 15 L 52 25 L 48 25 Z"
        self.assertEqual(measure("M 10 20 L 90 20", CHORD, ring), (0.0, ["outside"]))

    def test_centerline_bends_inward_on_either_side_of_a_shallow_notch(self):
        for side in [1, -1]:
            body = 20 - side * 10
            ink = f"M 0 {body} L 0 {40 - body} L 48 {40 - body} L 50 {20 - side * 0.2} L 52 {40 - body} L 100 {40 - body} L 100 {body} Z"
            points = [CHORD[0], CHORD[-1]]
            self.assertIn("outside", measure("M 10 20 L 90 20", points, ink)[1])
            path, bends = fit_stroke(ink, points)
            self.assertEqual(bends, 1)
            self.assertIn(" Q ", path)
            error, issues = measure(path, points, ink)
            self.assertLess(error, 1)
            self.assertFalse(issues)

    def test_large_gap_is_not_silently_approved(self):
        disconnected = "M 0 0 L 40 0 L 40 40 L 0 40 Z M 60 0 L 100 0 L 100 40 L 60 40 Z"
        path, _ = fit_stroke(disconnected, CHORD)
        self.assertIn("outside", measure(path, CHORD, disconnected)[1])


class ExportTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "graphics.txt"
        self.output = self.root / "svg"
        self.records = [dict(char=c, strokes=[RECT, RECT], medians=[CHORD, ARC]) for c in "𠀀一乙"]
        self.original = b"".join(encode(g) + b"\n" for g in self.records)
        self.source.write_bytes(self.original)

    def build(self, chars=None):
        with redirect_stderr(StringIO()):
            return export_centerlines(self.source, self.output, jobs=1, chars=chars)

    def test_only_svg_centerlines_are_distributed_in_original_order(self):
        summary = self.build(chars="乙𠀀")
        self.assertEqual(self.source.read_bytes(), self.original)
        self.assertEqual(summary["curved"], 2)
        glyphs = [
            json.loads(raw) for raw in (self.output / "graphics.txt").read_bytes().splitlines()
        ]
        for data, source in zip(glyphs, [self.records[0], self.records[2]], strict=True):
            self.assertEqual(data, read(self.output / "glyphs" / filename(data["char"])))
            self.assertEqual(len(data.pop("centerline")), 2)
            self.assertEqual(data, dict(char=source["char"], strokes=source["strokes"]))
        audit = check_centerlines(self.source, self.output, jobs=2, chars="乙𠀀")
        self.assertEqual((audit["flagged"], audit["glyphs"], audit["strokes"]), (0, 2, 4))
        with self.assertRaises(ValueError):
            check_centerlines(self.source, self.output)
        with self.assertRaises(FileExistsError):
            self.build()

    def test_fitter_statistics_do_not_override_an_issue_in_a_saved_stroke(self):
        self.build(chars="一")
        book = self.output / "graphics.txt"
        glyph = read(book)
        glyph["centerline"][1] = "M 90 15 Q 50 23 10 15"
        write(book, glyph)
        write(self.output / "glyphs" / filename("一"), glyph)
        summary = self.output / "summary.json"
        write(summary, {**read(summary), "graphics": checksum(book)})
        result = check_centerlines(self.source, self.output, chars="一")
        self.assertEqual(result["flagged"], 1)
        self.assertEqual(result["issues"]["一"][0]["stroke"], 2)
        self.assertIn("endpoints", result["issues"]["一"][0]["issues"])

    def test_separate_glyph_cannot_drift_from_the_book(self):
        self.build()
        write(self.output / "glyphs" / filename("乙"), {})
        with self.assertRaisesRegex(ValueError, "Single file differs"):
            check_centerlines(self.source, self.output, jobs=1)

    def test_invalid_input_is_atomic(self):
        for data in (
            self.original + self.original,
            b"{}\n",
            encode({**self.records[0], "centerline": []}),
        ):
            self.source.write_bytes(data)
            with self.assertRaises(ValueError):
                self.build()
            self.assertFalse(self.output.exists())
