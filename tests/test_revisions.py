import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.files import checksum, digest, encode, filename, read, snapshot, write
from songti.repair.runner import parents, revise, revise_one


class RevisionInputs(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.data = root / "input"
        self.source = root / "draft"
        self.dest = root / "revised"
        self.char = "甲"
        self.name = filename(self.char)
        self.file = self.source / "glyphs" / self.name
        path = "M 10 10 L 115 10 L 90 10 L 90 60 L 10 60 Z"
        self.glyph = dict(char=self.char, strokes=[path], medians=[[[15, 35], [85, 35]]])
        write(self.file, self.glyph)
        write(self.data / "font-inputs" / self.name, dict(char=self.char, path=path))
        write(
            self.data / "input.json",
            {"甲": {"count": 2, "official": None}, "乙": {"count": 1, "official": None}},
        )
        write(
            self.data / "catalog.json",
            dict(
                characters={
                    "甲": {"sequence": [["横"]]},
                    "乙": {"sequence": [["横"]]},
                }
            ),
        )
        snapshot(self.data)

    def test_revision_uses_the_library_order_and_pins_all_input_slots(self):
        prior = parents(self.source, ["甲", "乙"])
        self.assertIsNone(prior["乙"])
        summary = revise(self.data, self.source, self.dest, jobs=1, passes="retrace")
        self.assertEqual(summary["missing"], "乙")
        self.assertEqual(summary["modified"], 1)
        self.assertEqual(summary["source"], digest(encode(prior)))
        self.assertEqual(len(summary["code"]), 64)
        self.assertEqual(parents(self.source, ["甲", "乙"]), prior)
        edit = read(self.dest / "edits" / self.name)
        self.assertEqual(edit["parent"], prior[self.char])
        self.assertEqual(edit["sha256"], checksum(self.dest / "glyphs" / self.name))
        self.assertNotEqual(edit["sha256"], edit["parent"])
        self.assertTrue(read(self.dest / "edits" / filename("乙"))["missing"])

    def test_matching_number_of_lines_and_outlines_cannot_hide_a_missing_slot(self):
        job = (self.data, self.source, self.dest, self.char, ["retrace"], 2, checksum(self.file))
        with self.assertRaisesRegex(ValueError, "stroke count mismatch"):
            revise_one(job)
        self.assertFalse(self.dest.exists())

    def test_file_changed_since_snapshot_is_rejected_before_geometry(self):
        job = (self.data, self.source, self.dest, self.char, ["retrace"], 1, checksum(self.file))
        write(self.file, dict(self.glyph, medians=[[[85, 35], [15, 35]]]))
        with self.assertRaisesRegex(ValueError, "Content changed"):
            revise_one(job)
        self.assertFalse(self.dest.exists())
