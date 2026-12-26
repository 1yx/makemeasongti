import json
import unittest
from pathlib import Path

import numpy as np
from shapely.affinity import scale, translate
from shapely.geometry import box
from shapely.ops import unary_union

from engine.outlines import parse, shape
from engine.spatial_retry import prefer_anchored, rail_partition, trim_contact_guide


def ink_of(char):
    path = (
        Path(__file__).resolve().parents[1] / "data/font-inputs" / f"{ord(char):x}.json"
    )
    return shape(parse(json.loads(path.read_text())["path"]))


class NativeUpper(unittest.TestCase):
    def test_contact_is_shared_boundary_not_shared_ink(self):
        for char, index in [("籍", 2), ("笊", 5)]:
            with self.subTest(char=char):
                ink = ink_of(char)
                parts = rail_partition(ink, "撇横点" * 2)
                top = unary_union(parts)
                lower = ink.difference(top)
                self.assertAlmostEqual(sum(p.area for p in parts), top.area)
                self.assertTrue(
                    all(p.geom_type == "Polygon" and p.is_valid for p in parts)
                )
                self.assertGreater(
                    parts[index].boundary.intersection(lower.boundary).length, 20
                )
                self.assertAlmostEqual(top.intersection(lower).area, 0)
                self.assertAlmostEqual(top.area + lower.area, ink.area)
                self.assertLess(parts[1].centroid.x, parts[4].centroid.x)

    def test_one_rail_scales_with_ink_and_can_follow_other_role_order(self):
        left = unary_union(
            [g for g in ink_of("笃").geoms if g.bounds[3] > 800 and g.bounds[0] < 200]
        )
        ink = unary_union([left, box(100, 0, 420, 50)])
        for factor in (0.5, 1, 2):

            def move(g, factor=factor):
                return translate(scale(g, factor, factor, origin=(0, 0)), 15, -20)

            parts = rail_partition(move(ink), "横撇点")
            self.assertAlmostEqual(
                unary_union(parts).symmetric_difference(move(left)).area, 0
            )
            self.assertGreater(parts[0].centroid.x, parts[1].centroid.x)
            self.assertLess(parts[2].centroid.y, parts[0].centroid.y)

    def test_declines_missing_roles_extra_ink_and_missing_lower_operand(self):
        ink = ink_of("笃")
        for names in ("撇横点", "撇横点撇横竖", "撇横点撇横"):
            self.assertIsNone(rail_partition(ink, names))
        self.assertIsNone(
            rail_partition(unary_union([ink, box(0, 805, 15, 830)]), "撇横点" * 2)
        )
        self.assertIsNone(
            rail_partition(unary_union(rail_partition(ink, "撇横点" * 2)), "撇横点" * 2)
        )

    def test_clip_only_short_overhang_at_a_single_proven_seam(self):
        part, lower = box(0, 0, 10, 20), box(0, -10, 10, 0)
        line = np.array([[5, 19], [5, 8], [5, -2]])
        expected = np.array([[5, 19], [5, 8], [5, 0]])
        for step in (1, -1):
            np.testing.assert_array_equal(
                trim_contact_guide(line[::step], part, lower), expected[::step]
            )
        for other in (box(0, -10, 10, -1), box(0, -10, 10, 1)):
            self.assertIs(trim_contact_guide(line, part, other), line)
        for guide in (
            np.array([[5, 1], [5, -9]]),
            np.array([[5, 19], [5, -1], [7, 8]]),
        ):
            self.assertIs(trim_contact_guide(guide, part, lower), guide)

    def test_tied_retry_requires_overlap_and_keeps_rejections_and_passes(self):
        def draft(overlap=False, passed=False, rejected=False):
            parts = [box(0, 0, 1, 2), box(0, -2, 1, int(overlap))]
            gate = {
                "passed": passed,
                "rejected_layout": rejected,
                "anchored_slots": [1],
                "checks": [
                    {"name": "点", "reason": "" if passed else "缺少同类样本"},
                    {"name": "横", "reason": ""},
                ],
            }
            return (parts, parts), [], gate

        self.assertFalse(prefer_anchored(draft(), draft()))
        self.assertTrue(prefer_anchored(draft(overlap=True), draft()))
        self.assertFalse(prefer_anchored(draft(overlap=True), draft(rejected=True)))
        self.assertFalse(prefer_anchored(draft(passed=True), draft(passed=True)))
        self.assertTrue(prefer_anchored(draft(), draft(passed=True)))
