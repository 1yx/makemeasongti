"""A native serif can wrap around a shorter contact with a vertical rail."""

import unittest

from shapely.geometry import box

from songti.cut.joins.shoulder_contacts import restore_returns
from songti.geometry import parse, shape
from songti.inspect.stem_audit import stem_risks


def fixture(mid=False):
    a = (0, 112) if mid else (3, 103)
    b, c = (0, 100), (-30, 91)
    upper = "L0 210 L60 210" if mid else "L60 77"
    arc = "Q-4 95 -12 93 Q-20 91 -30 91"
    joint = f"L{a[0]} {a[1]}"
    left = "L-80 -65 L-130 -65 L-30 143"
    right = f"{upper} L60 -120 L0 -120 L0 100"
    loops = parse(f"M0 100 {arc} {left} {joint} {right} Z")
    parts = [
        shape(parse(f"M-30 91 {left} {joint} Z")),
        shape(parse(f"M0 100 {arc} {joint} {right} Z")),
    ]
    return parts, loops, {a, b, c}, {(c, a): "junction"}, (b, a)


class StemContactTests(unittest.TestCase):
    names = ("撇", "竖")

    def test_complete_arc_and_ink_preserved_at_head_and_mid_body(self):
        for mid in (False, True):
            parts, loops, corners, edges, short = fixture(mid)
            ink = shape(loops)
            self.assertEqual((parts[0] | parts[1]).symmetric_difference(ink).area, 0)
            (hit,) = stem_risks(self.names, parts, ink)
            self.assertEqual((hit["strokes"], hit["neighbor"]), ([2], 1))
            restore_returns(parts, self.names, loops, corners, edges, ink)
            self.assertEqual(edges, {short: "native-return"})
            self.assertEqual((parts[0] | parts[1]).symmetric_difference(ink).area, 0)
            self.assertEqual(parts[0].intersection(parts[1]).area, 0)
            self.assertTrue(all(p.is_valid and not p.interiors for p in parts))
            self.assertEqual(stem_risks(self.names, parts, ink), [])

    def test_protect_locked_overlapping_and_third_party_contacts(self):
        for condition in ("lock", "overlap", "third", "topology", "open"):
            parts, loops, corners, edges, short = fixture()
            ink = shape(loops)
            if condition == "third":
                parts.append(box(-4, 94, 0, 104))
            if condition == "overlap":
                parts[0] |= box(-10, 92, 10, 109)
                self.assertEqual(stem_risks(self.names, parts, ink), [])
            if condition == "topology":
                edges[next(iter(edges))] = "topology"
            if condition == "open":
                ink -= box(1, 101, 2, 102)
            initial = parts[:]
            restore_returns(
                parts,
                self.names + ("点",) * (len(parts) - 2),
                loops,
                corners,
                edges,
                ink,
                [0] if condition == "lock" else [],
            )
            self.assertEqual(initial, parts)
            self.assertNotIn(short, edges)

    def test_unshared_tip_and_internal_curve_are_not_evidence(self):
        parts, loops, *_ = fixture()
        self.assertEqual(stem_risks(["竖"], [parts[1]], shape(loops)), [])
        self.assertEqual(stem_risks(self.names, parts, shape(loops).buffer(1)), [])
