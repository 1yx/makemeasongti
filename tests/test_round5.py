import json
import unittest
from pathlib import Path

from shapely.geometry import Point, Polygon, box

from engine import compound_geometry as local
from engine import fold_rules, quad_audit
from engine.outline_gate import OutlineGate
from engine.segment_checks import exposed_cap


class RoundFive(unittest.TestCase):
    def test_kai_copy_and_version(self):
        patches = json.loads(Path("data/kai-patches.json").read_text())
        found = set()
        with Path("vendor/makemeahanzi/graphics.txt").open("rb") as graphics:
            for raw in graphics:
                row = json.loads(raw)
                k = row["character"]
                if k not in patches:
                    self.assertIs(
                        quad_audit.kai_medians(raw, row, patches), row["medians"]
                    )
                    continue
                found.add(k)
                a, b = patches[k]["swap"]
                before = row["medians"].copy()
                after = quad_audit.kai_medians(raw, row, patches)
                self.assertEqual(row["medians"], before)
                before[a - 1], before[b - 1] = before[b - 1], before[a - 1]
                self.assertEqual(after, before)
                self.assertIsNone(quad_audit.kai_medians(raw + b" ", row, patches))
        self.assertEqual(found, set("皲盖媾耩聃芈苒冉"))

    def test_distinct_nearest(self):
        g = OutlineGate.__new__(OutlineGate)
        g.model_tag = "atlas-v15"
        g.labels = list("甲乙乙丙丁戊己庚")
        g.ratios = dict(enumerate([1, 1.1, 1, 1.2, 1.3, 1.4, 1.5, 2]))
        v = ("齐横", "无", "无", "无", "无")
        g.members = {("横", v): range(8)}
        ids = g.reference_ids("甲", "横", v)
        self.assertEqual(g.nearest(ids, box(0, 0, 10, 10)), (2, 3, 4, 5, 6))
        g.originals = {"1": True}
        self.assertFalse(g.reference_ids("甲", "横", (*v[:4], "有")))

    def test_hook_return_diagnostic(self):
        model = {
            "shaft": 50,
            "scaled": ["钩部回伸"],
            "features": {"钩部回伸": [80, 60, 100], "钩尖高度": [20, 10, 30]},
            "vertical": False,
        }
        f = {"折后粗细": 50, "钩部回伸": 30, "钩尖高度": 20}

        def check():
            return fold_rules.score(model, [None, {"features": f}])

        self.assertFalse(check()["reason"])
        self.assertEqual(
            check()["measurement"]["diagnostic"]["钩部回伸"]["direction"], "短"
        )
        f["钩尖高度"] = 35
        self.assertEqual(check()["reason"], "钩尖高度异常")

    def test_hook_ownership(self):
        p = box(100, 0, 150, 300) | box(50, 20, 105, 35)
        extra = box(25, 20, 50, 35)
        self.assertNotIn("error", local.hook_face(p, p, []))
        self.assertEqual(local.hook_face(p, p | extra, [])["error"], "钩尖缺墨")
        self.assertEqual(
            local.hook_face(p, p | extra, [extra])["error"], "钩尖归属异常"
        )

    def test_cap_evidence(self):
        shaft = box(0, 0, 50, 300)
        arc = shaft | Point(50, 300).buffer(22).intersection(box(45, 270, 80, 300))
        straight = shaft | Polygon([(45, 275), (72, 300), (45, 300)])
        for p in (shaft, straight):
            self.assertFalse(exposed_cap(p, [], p))
        self.assertTrue(exposed_cap(arc, [], arc))
        self.assertFalse(exposed_cap(arc, [box(50, 270, 80, 300)], arc))

    def test_local_measurements(self):
        p = box(0, 0, 300, 30) | box(270, -250, 300, 30)

        def measure(q):
            return local.inspect(q, [[0, 15], [285, 15], [285, -250]], "横折")

        self.assertEqual(measure(p)["body"], 0)
        self.assertAlmostEqual(
            measure(p - Point(120, 30).buffer(9))["body"], 0.3, places=2
        )
        self.assertGreater(measure(p - box(290, 20, 301, 31))["bend"], 0.15)

    def test_point_spike_needs_shared_face(self):
        from engine.segment_checks import dot_seam_spike

        dot = Polygon([(0, 0), (28, 35), (0, 100), (60, 50)])
        neighbor = Polygon([(0, 0), (60, 50), (80, 0)])
        self.assertEqual(dot_seam_spike(dot, [neighbor]), [0, 0])
        self.assertIsNone(dot_seam_spike(dot, [box(-30, -30, 0, 0)]))
        self.assertIsNone(dot_seam_spike(box(0, 0, 30, 60), [neighbor]))

    def test_natural_horizontal_head(self):
        vec = ["横弧撇", "无", "无", "无", "无"]

        def read_face(dx):
            p = Polygon(
                [
                    (0, 300),
                    (350, 300),
                    (390, 340),
                    (460, 284),
                    (420, 263),
                    (320, 147),
                    (30, 0),
                    (20, 14),
                    (260, 172),
                    (330, 270),
                    (dx, 270),
                ]
            )
            return fold_rules.measure(p, vec)

        for dx in [0, 9]:
            rec = read_face(dx)
            self.assertTrue(rec.get("natural_head"))
            self.assertEqual(rec["features"]["横头错位"], dx)
        self.assertNotIn("natural_head", read_face(25))

    def test_straight_cap_requires_two_seams(self):
        from engine.segment_checks import straight_cap

        p = Polygon([(0, 0), (0, 300), (20, 320), (64, 300), (60, 270), (60, 0)])
        left = Polygon([(0, 300), (20, 320), (-50, 320)])
        right = Polygon([(64, 300), (60, 270), (120, 270)])
        self.assertTrue(straight_cap(p, [left, right]))
        self.assertFalse(straight_cap(p, [left]))
        self.assertFalse(straight_cap(p, [left, right, box(20, 290, 64, 321)]))

    def test_reversed_turn(self):
        p = box(0, 0, 400, 50)
        self.assertFalse(local.reversed_turn(p))
        disk = Point(180, 50).buffer(15)
        self.assertTrue(local.reversed_turn(p - disk))
        self.assertTrue(local.reversed_turn(p | disk))

    def test_crossing_notch_preserves_union(self):
        from engine.fold_contacts import restore_crossed_rail

        full = box(0, 0, 400, 32)
        bar = full - Polygon([(80, 0), (100, 8), (105, 0)])
        cross = box(70, -100, 130, 100)
        (restored,) = restore_crossed_rail(bar, cross)
        self.assertTrue(restored.equals(full))
        self.assertTrue((bar | cross).equals(restored | cross))
        self.assertFalse(list(restore_crossed_rail(bar, box(70, -100, 130, 9))))
        self.assertFalse(list(restore_crossed_rail(bar, box(100, -100, 130, 100))))

    def test_inverted_seated_bars(self):
        from engine.ownership import local_assignment_risks

        lower, upper = box(0, 0, 180, 30), box(0, 200, 370, 230)
        stems = [box(180, -50, 230, 120), box(370, -50, 430, 350)]
        names = ["横", "横", "竖", "竖"]
        (hit,) = local_assignment_risks(names, [lower, upper, *stems])
        self.assertEqual(hit["strokes"], [1, 2])
        self.assertFalse(list(local_assignment_risks(names, [upper, lower, *stems])))
        self.assertFalse(list(local_assignment_risks(names[:2], [lower, upper])))
