import json
import sys
import unittest
from pathlib import Path

from shapely.affinity import translate
from shapely.geometry import LineString, Polygon, box

sys.path.insert(0, str(Path("engine").resolve()))
from audit import native_return, ownership_risks, return_profile, shoulder_evidence

from engine.contour_model import register
from engine.outline_gate import OutlineGate
from engine.outlines import parse, shape
from engine.seam_review import shoulder_partition


def fixture(k):
    g = json.loads(Path(f"data/reviewed/{k}.json").read_text())
    ink = json.loads(Path(f"data/font-inputs/{ord(k):x}.json").read_text())
    return (
        [shape(parse(p)) for p in g["strokes"][:2]],
        g["medians"][:2],
        shape(parse(ink["path"])),
    )


class ShoulderTests(unittest.TestCase):
    names = ("横折", "竖折折钩")

    def test_tip_diagnostic_needs_two_independent_samples_per_group(self):
        features = ["倾竖折弯钩", "弧", "有", "无", "无"]
        name = self.names[1]
        bank = OutlineGate.__new__(OutlineGate)
        bank.models, bank.ratios = {}, {}
        bank.labels, bank.records = [], []
        for char, slot in zip("吗妈码驰骇", (5, 5, 7, 2, 2)):
            glyph = json.loads(Path(f"data/reviewed/{char}.json").read_text())
            part = shape(parse(glyph["strokes"][slot - 1]))
            bank.labels.append((char, name, features, slot))
            bank.records.append(register(part, features[0], features, name))
        bank.members = {(name, tuple(features)): range(5)}
        (_, hook), _, _ = fixture("验")
        result = return_profile(bank, "验", features, hook)
        self.assertEqual(result["references"], [["驰", 2], ["骇", 2]])
        # Leaving out one long return removes the necessary corroboration.
        self.assertIsNone(return_profile(bank, "驰", features, hook))

    def test_native_horizontal_and_diagonal(self):
        (stem, hook), medians, ink = fixture("验")
        self.assertFalse(shoulder_evidence(self.names, [stem, hook], medians, ink))
        a, b, (l, m, r) = shoulder_partition(stem, hook, ink)
        self.assertEqual(l[1], m[1])
        self.assertAlmostEqual(m[0], 317.083826, 5)
        self.assertLess(m[0], r[0])
        self.assertTrue(a.touches(b))
        self.assertTrue(a.union(b).equals(stem.union(hook)))
        self.assertTrue(
            b.boundary.intersection(a.boundary).equals(LineString([l, m, r]))
        )
        self.assertIsNone(shoulder_partition(a, b, ink))
        seats = shoulder_evidence(self.names, [a, b], medians, ink)
        self.assertTrue(native_return(b, medians[1], ink, [a], seats[0, 1]))
        self.assertFalse(ownership_risks(self.names, [a, b], seats))

    def test_flat_contact_stays_and_tip_requires_native_ink(self):
        (a, b), m, ink = fixture("驻")
        self.assertIsNone(shoulder_partition(a, b, ink))
        seat = shoulder_evidence(self.names, [a, b], m, ink)[0, 1]
        self.assertTrue(native_return(b, m[1], ink, [a], seat))
        x, y = m[1][-1]
        patch = box(x - 12, y - 18, x + 14, y + 20)
        self.assertIsNone(native_return(b.difference(patch), m[1], ink, [a], seat))
        self.assertIsNone(native_return(b, m[1], ink.union(patch), [a], seat))
        self.assertIsNone(native_return(b, m[1][::-1], ink, [a], seat))
        self.assertIsNone(native_return(b, m[1], ink, [a, patch], seat))

    def test_evidence_does_not_depend_on_order_or_donor(self):
        (p, q), m, ink = fixture("验")
        a, b, _ = shoulder_partition(p, q, ink)
        other = box(2000, 0, 2020, 50)
        names = ["竖", "竖折折钩", "横折"]
        lines = [[(2010, 45), (2010, 5)], m[1], m[0]]
        seats = shoulder_evidence(names, [other, b, a], lines, ink.union(other))
        self.assertIn((2, 1), seats)
        self.assertFalse(ownership_risks(names, [other, b, a], seats))
        self.assertFalse(shoulder_evidence(self.names, [a, b], [m[0][::-1], m[1]], ink))
        self.assertFalse(shoulder_evidence(self.names, [a, b], m, ink.buffer(10)))
        self.assertIsNone(shoulder_partition(translate(p, 0, 5), q, ink))

    def test_true_backtracking_and_incomplete_contacts_still_block(self):
        (p, q), m, ink = fixture("验")
        a, b, (l, mid, _) = shoulder_partition(p, q, ink)
        # A bite out of the horizontal rail creates an actual reversal.
        triangle = Polygon([l, (mid[0] - 8, mid[1] - 8), mid])
        parts = [a.union(triangle), b.difference(triangle)]
        seats = shoulder_evidence(self.names, parts, m, ink)
        self.assertFalse(seats)
        self.assertTrue(ownership_risks(self.names, parts, seats))
        self.assertIsNone(shoulder_partition(p, q, ink.difference(triangle.buffer(10))))
