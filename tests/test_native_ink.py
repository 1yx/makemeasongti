import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from shapely.geometry import box

from songti.cut.joins.junctions import adjust
from songti.cut.library import Library
from songti.cut.projection import Ink
from songti.files import filename, write
from songti.geometry import parse


class NativeInkTests(unittest.TestCase):
    outline = "M 0 0 L 90 0 L 90 20 L 0 20 Z"
    char = "一"

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name) / "font-inputs"
        self.library = Library.__new__(Library)
        self.library.data = self.folder.parent
        self.record = self.folder / filename(self.char)
        write(self.record, {"char": self.char, "path": self.outline})

    def test_retries_reuse_native_contours_without_mutating_them(self):
        with patch("songti.cut.projection.parse", wraps=parse) as decoding:
            first = self.library.ink(self.char)
            second = self.library.ink(self.char)
            decoding.assert_called_once_with(self.outline)
        self.assertIs(first, second)
        self.assertTrue(first.shape.equals(box(0, 0, 90, 20)))
        self.assertEqual(first.mask.shape, (384, 384))
        self.assertGreater(first.mask.sum(), 0)
        for buffer in (
            first.nodes,
            first.mask,
            first.loops[0].points,
            first.loops[0].vertices,
            *first.loops[0].lines[0],
        ):
            with self.assertRaises(ValueError):
                buffer[0] = 7

    def test_identifier_and_empty_glyph_fail_before_projection(self):
        for record in [dict(char="二", path=self.outline), dict(char=self.char, path="M 0 0 Z")]:
            write(self.record, record)
            with self.assertRaises(ValueError):
                Ink.load(self.folder, self.char)

    def test_repartition_only_needs_geometry_and_labels(self):
        original = self.library.ink(self.char)
        parts = [original.shape]
        guides = [np.array([[5, 10], [85, 10]])]
        self.assertEqual(adjust(["横"], parts, guides, original.loops), [])
        self.assertTrue(parts[0].equals(original.shape))
