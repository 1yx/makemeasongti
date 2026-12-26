import json
import unittest
from pathlib import Path

from shapely.geometry import Point, Polygon, box
from shapely.ops import unary_union

from engine.seam_review import contact_risks
from engine.spatial_retry import folded_edges, junctions, locked_crossing, solid


class Junctions(unittest.TestCase):
    def test_four_stroke_ink_ownership(self):
        # 饜 8/12/15/16 before joint cut. No glyph identity in the solver.
        case = json.loads(Path(__file__).with_name("junction_case.json").read_text())
        for order, scale in [([0, 1, 2, 3], 1), ([2, 1, 3, 0], 2), ([3, 0, 1, 2], 0.5)]:

            def scaled(path, scale=scale):
                return [(scale * x, scale * y) for x, y in path]

            parts = [Polygon(scaled(case["parts"][i])) for i in order]
            guides = [scaled(case["guides"][i]) for i in order]
            risks = list(contact_risks(parts))
            proposal, log = next(junctions(parts, guides, {1, 2, 3, 4}, risks))
            self.assertEqual(len(log["bridges"]), 3)
            self.assertFalse(list(contact_risks(proposal)))
            self.assertTrue(all(map(solid, proposal)))
            self.assertLess((unary_union(proposal) ^ unary_union(parts)).area, 0.001)
            self.assertAlmostEqual(
                sum(g.area for g in proposal), unary_union(parts).area, places=5
            )
            for pos, owner in [((445, 395), 0), ((628, 394), 2), ((640, 350), 3)]:
                self.assertTrue(
                    proposal[order.index(owner)].contains(Point(*scaled([pos])[0]))
                )

    def test_through_crossings_are_locked(self):
        bar = box(0, 90, 300, 120)
        self.assertTrue(locked_crossing(bar, box(40, 0, 70, 200), [], []))
        fold = unary_union(
            [box(40, 0, 70, 200), box(220, 0, 250, 200), box(40, 170, 250, 200)]
        )
        self.assertTrue(
            locked_crossing(
                bar,
                fold,
                [(0, 105), (300, 105)],
                [(55, 0), (55, 185), (235, 185), (235, 0)],
            )
        )

    def test_small_foldback(self):
        a, b = (
            box(0, 0, 200, 40),
            Polygon([(40, 0), (42, 0), (80, -15), (80, -120), (40, -120)]),
        )
        tip = Polygon([(40, 0), (42, 0), (48, -9)])
        parts = [a | tip, b - tip]
        out, _ = next(folded_edges(parts, list(contact_risks(parts))))
        self.assertTrue(out[0].equals(a))
        self.assertTrue(out[1].equals(b))

    def test_reconnect_keeps_original_zone_despite_boundary_artifacts(self):
        from engine.spatial_retry import conflict_zones

        case = json.loads(
            Path(__file__).with_name("junction_reconnected.json").read_text()
        )
        before = list(map(Polygon, case["before"]))
        parts = list(map(Polygon, case["parts"]))
        contacts = list(contact_risks(parts))
        self.assertEqual([r["rule"] for r in contacts], ["共用切分桥折返"])
        prior = conflict_zones(before, list(contact_risks(before)))
        self.assertEqual([ids for ids, _ in prior], [(0, 1, 2, 3)])
        self.assertEqual((parts[0] & parts[2]).geom_type, "GeometryCollection")
        ink = unary_union(parts)
        self.assertEqual(len(ink.interiors), 1)
        self.assertLess(Polygon(ink.interiors[0]).area, 1e-9)
        out, log = next(junctions(parts, case["guides"], {1, 2, 3}, contacts, prior))
        self.assertFalse(list(contact_risks(out)))
        self.assertLess((unary_union(out) ^ ink).area, 0.001)
        self.assertTrue(out[2].contains(Point(628, 394)))
        self.assertTrue(out[0].contains(Point(445, 395)))
        self.assertEqual(len(log["bridges"]), 3)
        self.assertFalse(list(junctions(parts, case["guides"], set(), contacts, prior)))

    def test_counter_in_joint_ink_is_preserved(self):
        from engine.spatial_retry import junction_partitions

        ring = [
            box(0, 0, 100, 20),
            box(0, 20, 20, 80),
            box(80, 20, 100, 80),
            box(0, 80, 100, 100),
        ]
        self.assertFalse(
            list(junction_partitions(ring, [[]] * 4, range(4), box(0, 0, 100, 100)))
        )

    def test_straighten_rail_without_touching_crossing(self):
        from engine.spatial_retry import horizontal_contacts

        bar = box(0, 40, 240, 70)
        shoulder = Polygon([(86, 40), (102, 40), (150, 0), (45, 0), (62, 15)])
        tip = Polygon([(86, 40), (102, 40), (62, 15)])
        checks = [{"name": "横", "reason": "局部差异"}, {"name": "横折", "reason": ""}]
        repaired, _ = next(horizontal_contacts([bar | tip, shoulder - tip], checks))
        self.assertTrue(repaired[0].equals(bar))
        self.assertTrue(repaired[1].equals(shoulder))
        self.assertFalse(list(horizontal_contacts([bar, box(60, 0, 115, 100)], checks)))
