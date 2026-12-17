import json
import unittest
from collections import Counter
from pathlib import Path

from shapely.geometry import Polygon

from bench.stroke_summary import PRODUCTION, summarize, visible, references


class GroupSummaries(unittest.TestCase):
    def test_covered_geometry_cannot_shift_or_resize_the_vote(self):
        line = [(25, 500), (25, 0)]
        body = "M 0 500 L 50 500 L 50 0 L 0 0 Z"
        variants = [
            "M 0 500 L 150 540 L 50 460 L 50 0 L 0 0 Z",
            "M 0 500 L 50 500 L 50 55 L 120 -20 L 0 0 Z",
            "M 0 500 L 150 540 L 50 460 L 50 55 L 120 -20 L 0 0 Z",
        ]
        for flags, changed in zip(
            [(True, False), (False, True), (True, True)], variants
        ):
            items = [("甲", 0, 0, line), ("乙", 0, 1, line)]
            baseline = summarize(items, flags, [body, body])
            other = summarize(items, flags, [body, changed])
            self.assertEqual(other, baseline)
            self.assertEqual(len(other["cuts"]), sum(flags))
            self.assertNotEqual(
                summarize(items, [False, False], [body, changed])["heat"],
                baseline["heat"],
            )

    def test_cut_keeps_returning_arm(self):
        shape = Polygon(
            [
                (0, 0),
                (0, 500),
                (300, 500),
                (300, 0),
                (250, 0),
                (250, 450),
                (50, 450),
                (50, 0),
            ]
        )
        body, marks = visible(
            shape, [(25, 0), (25, 475), (275, 475), (275, 0)], (True, False)
        )
        self.assertEqual(len(marks), 1)
        self.assertTrue(
            body.covers(Polygon([(250, 0), (300, 0), (300, 150), (250, 150)]))
        )
        self.assertLess(body.area, shape.area)

    def test_all_production_groups_and_no_other_samples(self):
        root = Path("data/candidates/stroke_atlas")

        def load(file):
            return json.loads((root / file).read_text().split("=", 1)[1][:-1])

        atlas = load("atlas.js")
        rows = load("summaries.js")
        counts = Counter(
            str(i)
            for g in atlas["glyphs"].values()
            if g["src"] in PRODUCTION
            for i in g["pathsGroups"]
        )
        self.assertEqual(set(rows), set(counts))
        pins = references()
        self.assertEqual(
            set(pins),
            {(r["name"], tuple(r["features"])) for r in rows.values() if r["count"]},
        )
        for id, r in rows.items():
            name, _, _, vec = atlas["groups"][int(id)]
            self.assertEqual((r["name"], r["features"]), (name, vec))
            refs = r["references"]
            if (name, tuple(vec)) not in pins:
                self.assertEqual((r["count"], refs, r["skipped"]), (0, [], []))
                continue
            self.assertEqual(refs, pins[name, tuple(vec)])
            self.assertEqual(r["count"], len(refs))
            if len(refs) > 1:
                model = r["contour"]
                if name in {"横撇", "横折钩", "竖折"}:
                    self.assertEqual(model["kind"], "fold")
                    self.assertIn("折峰高度", model["features"])
                    self.assertEqual(
                        set(model["features"]), set(r["measurement"]["features"])
                    )
                elif name == "撇":
                    self.assertEqual(model["kind"], "pie")
                    self.assertEqual(len(model["median"]), 11)
                    self.assertNotIn("points", model)
                else:
                    self.assertTrue(Polygon(model["points"]).is_valid)
                    self.assertEqual(len(model["points"]), len(model["band"]))
                    self.assertGreater(min(model["band"]), 0)
            else:
                self.assertIsNone(r["contour"])
            self.assertLessEqual(len(refs), min(5, counts[id]))
            self.assertEqual(len({k for k, _ in refs}), len(refs))
            self.assertIn([r["key"], r["stroke"]], refs)
            for k, i in refs:
                g = atlas["glyphs"][k]
                self.assertIn(g["src"], PRODUCTION)
                self.assertEqual(g["pathsGroups"][i - 1], int(id))
            self.assertFalse(r["skipped"])
            self.assertEqual(len(r["cuts"]), vec[3:].count("有"))
            g = atlas["glyphs"][r["key"]]
            self.assertIn(g["src"], PRODUCTION)
            self.assertEqual(g["pathsGroups"][r["stroke"] - 1], int(id))
