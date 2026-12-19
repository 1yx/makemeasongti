import json
from pathlib import Path
import subprocess
import unittest

from shapely.affinity import scale
from shapely.geometry import box
from shapely.ops import unary_union

from engine.components import detached_layout
from engine.native_regions import diagonal_axis, restore
from engine.outlines import parse, shape
from engine.seam_review import through


def ink(k):
    return shape(
        parse(json.loads(Path(f"data/font-inputs/{ord(k):x}.json").read_text())["path"])
    )


class NativeRegionsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = json.loads(Path("data/catalog.json").read_text())
        cls.atoms = json.loads(
            subprocess.check_output(["node", "engine/structure.mjs", "处厌网旭抛局虏"])
        )

    def layout(self, k):
        return detached_layout(k, self.atoms[k], self.catalog["models"], ink(k))

    def test_regions_cover_independent_ink_once(self):
        for k, counts in {
            "处": [3, 2],
            "厌": [2, 4],
            "网": [2, 2, 2],
            "旭": [2, 4],
            "抛": [3, 2, 2],
            "局": [4, 3],
            "虏": [6, 2],
        }.items():
            with self.subTest(k=k):
                groups = self.layout(k)
                self.assertEqual([len(ids) for ids, _ in groups], counts)
                self.assertEqual(
                    [i for ids, _ in groups for i in ids], list(range(sum(counts)))
                )
                self.assertTrue(unary_union([p for _, p in groups]).equals(ink(k)))
                for i, (_, p) in enumerate(groups):
                    self.assertTrue(all(p.disjoint(q) for _, q in groups[:i]))
        self.assertLess(
            self.layout("网")[1][1].centroid.x, self.layout("网")[2][1].centroid.x
        )

    def test_crossings_keep_both_arms(self):
        for k, index in [("旭", 0), ("抛", 1), ("处", 0)]:
            ids, p = self.layout(k)[index]
            names = [self.atoms[k][i]["feature"] for i in ids]
            for factor in (0.75, 1, 1.25):
                with self.subTest(k=k, factor=factor):
                    g = scale(p, factor, factor)
                    parts = restore(names, g)
                    self.assertIsNotNone(parts)
                    self.assertTrue(unary_union(parts).equals(g))
                    self.assertTrue(through(*parts[-2:]))
                    if k == "处":
                        self.assertEqual(parts[0].intersection(parts[1]).area, 0)
                    else:
                        self.assertAlmostEqual(
                            parts[0].intersection(parts[1]).area,
                            parts[0].intersection(parts[1]).envelope.area,
                        )
        self.assertIsNone(restore(["撇", "横折弯钩"], box(0, 0, 500, 500)))
        self.assertIsNone(restore(["横折弯钩", "撇"], self.layout("旭")[0][1]))

    def test_side_contacts_stop_at_hook(self):
        for k in "水求":
            names = [a[0] for a in self.catalog["characters"][k]["sequence"]]
            parts = restore(names, ink(k))
            self.assertTrue(unary_union(parts).equals(ink(k)))
            overlaps = [
                (i, j)
                for j, p in enumerate(parts)
                for i, q in enumerate(parts[:j])
                if p.intersection(q).area > 0.001
            ]
            self.assertEqual(overlaps, [(0, 1)] if k == "求" else [])
            self.assertLess(
                parts[names.index("竖钩")].bounds[2],
                parts[names.index("平撇")].bounds[0],
            )
            self.assertIsNone(restore(names + ["竖钩"], ink(k)))

    def test_axis_rejects_discontinuous_sections(self):
        with self.assertRaises(ValueError):
            diagonal_axis(box(0, 0, 100, 100).difference(box(20, 20, 80, 80)), "提")
