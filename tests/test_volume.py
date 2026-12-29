"""End-to-end binding tests for the archive writer using synthetic evidence."""

from contextlib import redirect_stderr
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from songti.files import checksum, digest, encode, filename, read, snapshot, write
from songti.inspect.runner import inspector_id
from songti.volume import check, publish


class VolumeTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.refs = self.root / "refs"
        self.drafts = self.root / "drawings"
        self.audit = self.root / "audit"
        self.out = self.root / "volume"
        char = "一"
        file = filename(char)
        self.glyph = self.drafts / "glyphs" / file
        self.evidence = self.audit / "evidence" / file
        self.frame = self.audit / "browser" / file
        outline = "M 100 390 L 100 450 L 890 450 L 890 390 Z"
        ink = self.refs / "font-inputs" / file
        write(self.refs / "input.json", {char: dict(count=1, official="1")})
        write(self.refs / "order-reference.json", dict(codes={}))
        write(ink, dict(char=char, path=outline))
        write(self.glyph, dict(char=char, strokes=[outline], medians=[[[110, 420], [880, 420]]]))
        sha = checksum(self.glyph)
        runtime = dict(version="test-screen", kai="font")
        write(self.audit / "browser/runtime.json", runtime)
        pixels = dict(loss=0, added=0)
        masks = dict(heiti=[], kai=[])
        write(
            self.frame,
            dict(
                sha256=sha,
                source=checksum(ink),
                font=runtime["kai"],
                version=runtime["version"],
                normal=pixels,
                area=pixels,
                masks=masks,
            ),
        )
        norm = dict(code="1", standard="GF0023")
        geometry = dict(sha256=sha, count=1, font_sha256=checksum(ink), pixels=[0, 0], ref="GF0023")
        panels = dict(sha256=sha, masks=digest(encode(masks)), reference="synthetic")
        decision = dict(norm=norm, issues=[], trajectory="synthetic", points=1)
        write(
            self.evidence,
            dict(
                char=char,
                sha256=sha,
                browser=checksum(self.frame),
                geometry=geometry,
                panels=panels,
                decision=decision,
            ),
        )
        row = dict(
            char=char,
            sha256=sha,
            reference="synthetic",
            trajectory="synthetic",
            strokes=1,
            issues=[],
            evidence=checksum(self.evidence),
        )
        results = self.audit / "results.json"
        write(results, {file[:-5]: row})
        write(
            self.audit / "summary.json",
            dict(
                total=1,
                passed=1,
                flagged=0,
                review="",
                strokes=1,
                results=checksum(results),
                runtime=runtime,
                inspector=inspector_id(),
                references=snapshot(self.refs),
            ),
        )

    def export(self):
        with redirect_stderr(StringIO()):
            return publish(self.refs, self.drafts, self.audit, self.out)

    def test_roundtrip_and_no_overwrite(self):
        published = self.export()
        self.assertFalse(list(self.out.rglob("*.html")))
        self.assertEqual(published, check(self.out))
        public = read(self.out / "graphics.txt")
        self.assertEqual(set(public), {"char", "strokes", "centerline"})
        self.assertEqual(public["strokes"], read(self.glyph)["strokes"])
        self.assertEqual(public["centerline"], ["M 110 420 L 880 420"])
        proof = read(self.out / "evidence.jsonl")
        self.assertEqual(proof["sha256"], checksum(self.glyph))
        self.assertEqual(proof["published"], checksum(self.out / "graphics.txt"))
        self.assertEqual(published["centerline"]["source"], checksum(self.glyph))
        self.assertNotIn("points.txt", [p.name for p in self.out.iterdir()])
        with self.assertRaises(FileExistsError):
            self.export()
        self.assertEqual(published, check(self.out))

    def test_svg_check_can_block_a_drawing_after_the_point_audit_passes(self):
        from songti.centerline_check import check_centerlines

        def reverse_one_path(points, out, **kwargs):
            book = out / "graphics.txt"
            glyph = read(book)
            glyph["centerline"] = ["M 880 420 L 110 420"]
            write(book, glyph)
            write(out / "glyphs" / self.glyph.name, glyph)
            summary = out / "summary.json"
            write(summary, {**read(summary), "graphics": checksum(book)})
            return check_centerlines(points, out, **kwargs)

        with patch("songti.volume.check_centerlines", side_effect=reverse_one_path):
            with self.assertRaisesRegex(ValueError, "Centerline review required.*endpoints"):
                self.export()
        self.assertFalse(self.out.exists())
        self.assertFalse(list(self.root.glob(".volume-*")))

    def test_edited_inputs_leave_no_partial_publication(self):
        for path in (
            self.glyph,
            self.evidence,
            self.frame,
            self.audit / "results.json",
            self.refs / "input.json",
        ):
            with self.subTest(path=path):
                before = path.read_bytes()
                path.write_bytes(before + b" ")
                with self.assertRaises(ValueError):
                    self.export()
                self.assertFalse(self.out.exists())
                self.assertFalse(list(self.root.glob(".volume-*")))
                path.write_bytes(before)

    def test_screen_defect_even_with_recomputed_integrity_digests(self):
        frame = read(self.frame)
        frame["area"]["loss"] = 1
        write(self.frame, frame)
        write(self.evidence, dict(read(self.evidence), browser=checksum(self.frame)))
        results = self.audit / "results.json"
        table = read(results)
        next(iter(table.values()))["evidence"] = checksum(self.evidence)
        write(results, table)
        summary = self.audit / "summary.json"
        write(summary, dict(read(summary), results=checksum(results)))
        with self.assertRaisesRegex(ValueError, "Display defect"):
            self.export()
        self.assertFalse(self.out.exists())

    def test_mixed_catalogue_cannot_be_repaired_by_resnapshotting(self):
        self.export()
        catalogue = self.out / "catalogue.json"
        data = read(catalogue)
        data["一"]["reference"] = "another"
        write(catalogue, data)
        snapshot(self.out)
        with self.assertRaisesRegex(ValueError, "Inconsistent volume"):
            check(self.out)

    def test_closed_or_mixed_glyph_rejected_even_if_resnapshotted(self):
        self.export()
        book = self.out / "graphics.txt"
        glyph = read(book)
        for bad in [
            dict(glyph, medians=read(self.glyph)["medians"]),
            dict(glyph, centerline=[glyph["centerline"][0] + " Z"]),
            dict(glyph, centerline=["M 100 420 L 120 420 M 120 420 L 200 420"]),
        ]:
            with self.subTest(fields=list(bad)):
                write(book, bad)
                write(self.out / "glyphs" / self.glyph.name, bad)
                summary = self.out / "summary.json"
                write(summary, {**read(summary), "graphics": checksum(book)})
                snapshot(self.out)
                with self.assertRaisesRegex(ValueError, "open centerline|Invalid SVG record"):
                    check(self.out)

    def test_cannot_substitute_the_inspected_point_drawing(self):
        self.export()
        path = self.out / "evidence.jsonl"
        proof = read(path)
        proof["sha256"] = proof["published"]
        write(path, proof)
        snapshot(self.out)
        with self.assertRaisesRegex(ValueError, "centerline evidence"):
            check(self.out)
