import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon, box
from engine.outlines import parse, shape
from engine.pie_rules import crossing_repairs, fit, measure, score
from engine.admission import production_seeds, read, vetoes
from bench.stroke_summary import references, visible


class PieRules(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pool = production_seeds(Path("data"), vetoes())
        cls.vec = ("长撇", "有", "无", "无", "无")
        refs = references()["撇", cls.vec]
        samples = [cls.load(k, i) for k, i in refs]
        cls.model = fit([(None, measure(p, cls.vec)) for p in samples])
        cls.original = samples[0]

    @classmethod
    def load(cls, k, i):
        path = (
            cls.pool[k][0]
            if k in cls.pool
            else Path(f"data/candidates/gsc1_quad3500/glyphs/{k}.json")
        )
        return shape(parse(read(path)["strokes"][i - 1]))

    def check(self, p):
        return score(self.model, (None, measure(p, self.vec)))

    def test_unobserved_terminal_station_is_not_a_zero_width(self):
        import json

        vec = ("短撇", "有", "无", "无", "无")
        rows = [(None, measure(self.load(k, 1), vec)) for k in "向鸟"]
        model = fit(rows)
        self.assertIsNone(model["median"][-1])
        self.assertIsNone(model["low"][-1])
        self.assertTrue(all(v is not None for v in model["low"][:-1]))
        json.dumps(model, allow_nan=False)
        for row in rows:
            self.assertFalse(score(model, row)["reason"])

    def test_covered_tail_of_falling_stroke(self):
        glyph = read(Path("data/candidates/gsc1_quad3500/glyphs/严.json"))
        p = shape(parse(glyph["strokes"][4]))
        body, cuts = visible(p, glyph["medians"][4], (False, True), "长撇")
        self.assertEqual(len(cuts), 1)
        self.assertLess(body.area, p.area)
        r = measure(body, (*self.vec[:4], "有"))
        self.assertIn("衬线回收", r["features"])
        self.assertNotIn("收笔切面", r["features"])
        self.assertNotIn("收笔偏角", r["features"])

    def test_short_span_with_serif(self):
        p = self.load("你", 1)
        result = self.check(p)
        self.assertFalse(result["reason"])
        self.assertNotIn("points", self.model)
        r = result["measurement"]
        self.assertEqual(len(r["lines"]), 11)
        self.assertGreater(r["width"][0], r["width"][-1])
        self.assertLess(
            p.hausdorff_distance(Polygon(np.array(r["path"]) * [1, -1])), 0.02
        )

    def test_both_edges_and_head(self):
        p = self.original
        x, y, X, Y = p.bounds
        mid = (y + Y) / 2
        from shapely.geometry import LineString

        a, _, b, _ = p.intersection(LineString([(x, mid), (X, mid)])).bounds
        for bad in (
            p.union(box(b - 10, mid - 6, b + 28, mid + 6)),
            p.difference(box(a - 20, mid - 7, a + 20, mid + 7)),
            p.difference(box(X - 32, Y - 56, X + 10, Y + 10)),
        ):
            self.assertTrue(self.check(bad)["reason"])

    def test_covered_caps_not_scored(self):
        for (name, v), refs in references().items():
            if name != "撇":
                continue
            members = []
            for k, i in refs:
                g = read(self.pool[k][0])
                body, _ = visible(
                    self.load(k, i),
                    g["medians"][i - 1],
                    tuple(x == "有" for x in v[3:]),
                    v[0],
                )
                r = measure(body, v)
                self.assertEqual("头部切面" in r["features"], v[3] == "无")
                self.assertEqual("收笔切面" in r["features"], v[4] == "无")
                members.append((None, r))
            # A singleton has no independent model after excluding itself.
            if len(members) == 1:
                continue
            for j, r in enumerate(members):
                self.assertFalse(
                    score(fit(members[:j] + members[j + 1 :]), r)["reason"], refs[j]
                )

    def test_overlap_required_to_trim_spike(self):
        p = Polygon(
            [(0, 0), (60, 0), (60, 80), (78, 87), (60, 94), (60, 180), (0, 180)]
        )
        self.assertFalse(list(crossing_repairs(p, box(20, 80, 68, 95))))
        bar = box(0, 75, 150, 100)
        (q,) = crossing_repairs(p, bar)
        self.assertTrue(p.union(bar).equals(q.union(bar)))
        self.assertTrue(q.equals(box(0, 0, 60, 180)))

    def test_fill_only_shared_hole_then_remove_bar_spur(self):
        from engine.pie_rules import falling_candidates

        p = Polygon([(0, 0), (60, 0), (60, 80), (78, 87), (60, 94),
                     (60, 180), (0, 180)])
        gap = box(25, 25, 28, 28)
        cut = p.difference(gap)
        bar = box(0, 75, 150, 100)
        names = ["横", "撇", "横折"]
        for other in (box(30, 24, 50, 32), box(26, 24, 50, 32)):
            self.assertFalse(list(falling_candidates([bar, cut, other], names, 1)))
        other = box(20, 24, 50, 32)
        trial = list(falling_candidates([bar, cut, other], names, 1))
        fixed, log = trial[-1]
        self.assertTrue(fixed.equals(box(0, 0, 60, 180)))
        self.assertEqual([r["strokes"] for r in log], [[2, 3], [2, 1]])
        self.assertTrue(cut.union(other).union(bar).equals(fixed.union(other).union(bar)))
        self.assertFalse(list(falling_candidates([bar, fixed, other], names, 1)))

    def test_head_scales_with_shaft_but_not_with_damaged_tip(self):
        from copy import deepcopy
        sample = measure(self.original, self.vec)
        narrow = deepcopy(sample)
        narrow["width"] = [w * .8 if w else None for w in sample["width"]]
        narrow["features"]["头部切面"] *= .8
        result = score(self.model, (None, narrow))
        self.assertFalse(result["reason"])
        actual = result["measurement"]
        self.assertEqual(set(actual["normalized"]), {"头部切面"})
        self.assertAlmostEqual(actual["normalized"]["头部切面"],
                               narrow["features"]["头部切面"]/actual["scale"], delta=.02)
        narrow["features"]["头部切面"] *= .4
        self.assertEqual(score(self.model, (None, narrow))["reason"], "头部切面异常")
