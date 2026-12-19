import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import box
from shapely.ops import unary_union

from engine.admission import read
from engine.bars import detached_crossings
from engine.outlines import parse, shape


class DetachedCrossings(unittest.TestCase):
    def test_partial_window_preserves_exposed_head_and_both_bars(self):
        ink = shape(parse(read(Path("data/font-inputs/4e3e.json"))["path"]))
        for bounds in ([[154, -76], [862, 280]], [[130, -60], [926, 272]]):
            group, parts = detached_crossings(ink, np.array(bounds), ["横", "横", "竖"])
            upper, lower, stem = parts
            self.assertTrue(unary_union(parts).equals(group))
            self.assertEqual(stem.bounds, (473.088, -78.848, 574.464, 500.736))
            self.assertTrue(upper.disjoint(lower))
            for bar in (upper, lower):
                self.assertAlmostEqual(bar.intersection(stem).area, 67.584 * 30.72)

    def test_terminal_contact_and_ambiguous_location_are_not_crossings(self):
        names = ["横", "横", "竖"]
        bounds = np.array([[0, 0], [1000, 500]])
        bars = [box(0, y, 400, y+30) for y in (100, 250)]
        terminal = unary_union([*bars, box(180, 0, 240, 250)])
        self.assertIsNone(detached_crossings(terminal, bounds, names))
        cross = unary_union([*bars, box(180, 0, 240, 400)])
        from shapely.affinity import translate
        self.assertIsNotNone(detached_crossings(cross, bounds, names))
        pair = cross.union(translate(cross, xoff=500))
        self.assertIsNone(detached_crossings(pair, bounds, names))


class InterleavedRegions(unittest.TestCase):
    def test_position_and_interrupted_order(self):
        import json
        import subprocess
        from engine.bars import interleaved_regions

        models = read(Path("data/catalog.json"))["models"]
        cases = json.loads(subprocess.check_output(["node", "engine/structure.mjs", "乖乘巫噩爽女"]))
        for key, atoms in cases.items():
            with self.subTest(key=key):
                ink = shape(parse(read(Path(f"data/font-inputs/{ord(key):x}.json"))["path"]))
                regions = interleaved_regions(ink, atoms, models, key)
                if key == "巫":
                    self.assertEqual([ids for ids, _ in regions], [[0, 1, 6], [2, 3], [4, 5]])
                    continue
                if key not in "乖乘":
                    self.assertIsNone(regions)
                    continue
                (main, frame), (west, left), (east, right) = regions
                self.assertEqual(main, [0, 1, 2] + ([8, 9] if key == "乘" else []))
                self.assertEqual(west, [3, 4, 5])
                self.assertEqual(east, [6, 7])
                self.assertLess(left.bounds[2], right.bounds[0])
                self.assertTrue(frame.covers(box(390, 605, 660, 620)))
                # The same geometry cannot override contrary catalog order.
                swapped = atoms.copy()
                swapped[1], swapped[4] = swapped[4], swapped[1]
                self.assertIsNone(interleaved_regions(ink, swapped, models, key))

    def test_inserted_rows_follow_weight_and_require_aligned_counters(self):
        import json
        import subprocess
        from shapely.affinity import scale
        from shapely.geometry import Polygon
        from engine.bars import inserted_rows

        key = "秉"
        glyph = read(Path("data/catalog.json"))["models"][key]["glyph"]
        atoms = json.loads(subprocess.check_output(["node", "engine/structure.mjs", key]))[key]
        ink = shape(parse(read(Path("data/font-inputs/79c9.json"))["path"]))
        outer, inner, low, high = inserted_rows(ink, atoms, glyph, key)
        self.assertEqual(outer, [0, 1, 5, 6, 7])
        self.assertEqual(inner, [2, 3, 4])
        self.assertLess(low, 261)
        self.assertGreater(high, 557)
        scaled = scale(ink, 2, 2, origin=(0, 0))
        self.assertEqual(inserted_rows(scaled, atoms, glyph, key)[2:], (2*low, 2*high))
        self.assertIsNone(inserted_rows(ink, atoms, dict(glyph, order=[]), key))
        skew = Polygon(ink.exterior, [ink.interiors[0], box(560, 430, 740, 510).exterior])
        self.assertIsNone(inserted_rows(skew, atoms, glyph, key))
