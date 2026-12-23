import unittest
from pathlib import Path

from shapely.geometry import box, Polygon
from bench.stroke_summary import fixed_references, visible
from engine.admission import production_seeds, read, vetoes
from engine.contour_model import register, fit, score
from engine.outlines import parse, shape


class FoldRules(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pool = production_seeds(Path("data"), vetoes())
        cls.items = {}
        # Keep the original fold geometry cases independent of donor eligibility.
        cls.samples = fixed_references()
        for (name, vec), refs in cls.samples.items():
            if name not in {"横折钩", "竖折", "横撇"}:
                continue
            records = []
            for k, i in refs:
                archive = Path(f"data/candidates/gsc1_production/glyphs/{k}.json")
                g = read(pool[k][0] if k in pool else archive)
                poly = shape(parse(g["strokes"][i - 1]))
                body, _ = visible(
                    poly, g["medians"][i - 1], [v == "有" for v in vec[3:]], vec[0]
                )
                records.append(register(body, vec[0], vec, name))
                cls.items[k, i] = (name, vec, body, records)

    def check(self, key, mutate):
        name, vec, body, records = self.items[key]
        model = fit(records[1:], vec[0])

        def run(poly):
            return score(model, register(poly, vec[0], vec, name), vec[0])

        self.assertFalse(run(body)["reason"])
        changed = mutate(body, records[0][1])
        self.assertTrue(changed.is_valid)
        self.assertTrue(run(changed)["reason"])

    def test_hook_cut_off(self):
        def remove_hook(p, r):
            x, y, X, Y = p.bounds
            return p.difference(box(x - 1, y - 1, r["corner"][0] - 10, y + 120))

        self.check(("门", 3), remove_hook)

    def test_spike_between_sections(self):
        def spike(p, r):
            a, b = r["lines"][15:17]
            x = (a[1][0] + b[1][0]) / 2
            y = -(a[1][1] + b[1][1]) / 2
            return p.union(Polygon([(x - 5, y - 4), (x + 24, y), (x - 5, y + 4)]))

        self.check(("门", 3), spike)
        self.check(("又", 1), spike)
        self.check(("世", 5), spike)

    def test_visible_features_only(self):
        for name, vec, _, records in self.items.values():
            r = records[0][1]
            self.assertEqual(r["kind"], "fold")
            f = r["features"]
            if vec[3] == "有":
                self.assertNotIn("横头错位", f)
                self.assertNotIn("竖头展宽", f)
            if vec[4] == "有":
                self.assertFalse({"撇端粗细", "横尾高度", "钩尖高度"} & f.keys())
                if name == "横撇":
                    self.assertIn("折后转角", f)
                    self.assertEqual(len(r["lines"]), 22)
            self.assertIn("折峰高度", f)

    def test_covered_pie_requires_a_visible_descending_arm(self):
        from engine.outline_gate import OutlineGate
        pool = production_seeds(Path("data"), vetoes())
        vec = ("横直撇", "无", "无", "无", "有")
        gate = OutlineGate.__new__(OutlineGate)
        ids = self.samples["横撇", vec]
        gate.models = {}
        gate.labels = [[k, "横撇", vec, i] for k, i in ids]
        gate.members = {("横撇", vec): list(range(len(ids)))}
        gate.records = self.items[tuple(ids[0])][3]
        for k, i in [("吼", 4), ("痛", 6), ("踊", 8), ("学", 6)]:
            g = read(pool[k][0])
            poly = shape(parse(g["strokes"][i-1]))
            line = g["medians"][i-1]
            row = gate.compare(k, "横撇", vec, poly, line)
            self.assertFalse(row["reason"], k)
        corner = -row["measurement"]["corner"][1]
        for bad, guide in [
            (box(100, 500, 700, 530), [(100, 515), (700, 515)]),
            (poly.intersection(box(0, corner-65, 1024, 1024)), line),
        ]:
            self.assertTrue(gate.compare("学", "横撇", vec, bad, guide)["reason"])

    def test_straight_and_curved_hooks(self):
        _, vec, _, straight = self.items["巾", 2]
        _, curve, _, bent = self.items["勺", 2]
        self.assertTrue(score(fit(straight, vec[0]), bent[0], vec[0])["reason"])
        self.assertTrue(score(fit(bent, curve[0]), straight[0], curve[0])["reason"])

    def test_curved_hook_height_needs_independent_corner_evidence(self):
        from engine.corner_profile import profile
        from engine.outline_gate import OutlineGate

        name, vec, _, records = self.items["勺", 2]
        ids = self.samples[name, vec]
        gate = OutlineGate.__new__(OutlineGate)
        gate.labels = [[k, name, vec, i] for k, i in ids]
        gate.members = {(name, vec): list(range(len(ids)))}
        gate.profiles = [profile(self.items[k, i][2]) for k, i in ids]
        glyph = read(Path("data/confirmed/鸳.json"))
        strokes = [shape(parse(s)) for s in glyph["strokes"]]
        ink = shape(parse(read(Path("data/font-inputs") / f"{ord('鸳'):x}.json")["path"]))
        poly, line = strokes[6], glyph["medians"][6]
        body, _ = visible(poly, line, [True, False], vec[0])
        row = score(fit(records, vec[0]), register(body, vec[0], vec, name), vec[0])
        row.update(features=list(vec), samples=len(ids))
        self.assertEqual(row["reason"], "钩尖高度异常")

        def review(**changes):
            trial = dict(row, **changes)
            gate.confirm_corners("鸳", name, trial, poly, line, ink, strokes[:6] + strokes[7:])
            return trial

        self.assertFalse(review()["reason"])
        self.assertTrue(review(local=0.31)["reason"])
        self.assertTrue(review(measurement={"outliers": ["钩尖高度", "折后突变"]})["reason"])
        self.assertTrue(review(segment_error=True)["reason"])
        self.assertTrue(review(reason="折后突变异常")["reason"])

    def test_hook_uses_shaft_as_independent_scale(self):
        _, vec, _, samples = self.items["巾", 2]
        model = fit(samples, vec[0])
        r = score(model, samples[0], vec[0])["measurement"]
        self.assertIn("折肩外伸", r["normalized"])
        self.assertNotIn("折后粗细", r["normalized"])
        self.assertNotIn("折后转角", r["normalized"])
        self.assertNotIn("横缘突变", r["normalized"])
        self.assertEqual(r["features"], samples[0][1]["features"])

    def test_hook_return_cannot_anchor_the_top_arm(self):
        from engine.fold_rules import landmarks
        p = Polygon([(100, 600), (240, 600), (240, 0), (20, 0),
                     (20, 25), (180, 40), (180, 570), (100, 570)])
        _, pts, _, top, *_ = landmarks(p, "齐横直折")
        self.assertEqual(pts[top, 1], 600)
