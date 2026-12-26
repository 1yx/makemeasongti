import unittest

from bench.horizontal_ab import Native, Segment, contact_intrusions, partition


class HorizontalVectorComparison(unittest.TestCase):
    def test_tangent_terminal_and_orientation(self):
        raw = "M0 30 L90 30 L110 60 Q140 40 160 20 Q150 0 130 0 L0 0 Z"
        back = "M0 0 L130 0 Q150 0 160 20 Q140 40 110 60 L90 30 L0 30 Z"
        for path in raw, back:
            edges, gaps = partition(path, Native(raw))
            self.assertEqual(len(edges), 6)
            self.assertEqual(edges[4][0].a, 130)
            self.assertEqual([e[0].source for e in edges], list("LLQQLL"))
            self.assertFalse(gaps)

    def test_wrong_control_is_not_a_match(self):
        native = Native("M0 0 Q4 2 10 0 L10 -3 L0 -3 Z")
        (seg,) = native.trace(Segment(0j, 10 + 0j, 4 + 3j))
        self.assertEqual(seg.source, "?")

    def test_crossing_preserves_both_rails(self):
        raw = "M0 20 L40 20 L40 50 L60 50 L60 20 L100 20 L100 0 L60 0 L60 -30 L40 -30 L40 0 L0 0 Z"
        h = "M0 20 L100 20 L100 0 L0 0 Z"
        v = "M40 50 L60 50 L60 -30 L40 -30 Z"
        edges, gaps = partition(h, Native(raw))
        self.assertEqual(len(edges), 4)
        self.assertEqual([p.source for p in edges[0]], list("L?L"))
        self.assertEqual([g[2] for g in gaps], [[0, 0], [0, 0]])
        self.assertFalse(contact_intrusions(edges, [h, v], 1))
        bent = "M0 20 L40 20 L45 15 L60 20 L100 20 L100 0 L0 0 Z"
        edges, gaps = partition(bent, Native(raw))
        self.assertEqual(len(edges), 4)
        self.assertGreater(max(gaps[0][2]), 45)

    def test_neighbor_inside_end_contact(self):
        raw = "M-10 40 L20 40 L10 20 L100 20 L100 0 L0 0 L-10 -10 Z"
        neighbor = "M-10 40 L20 40 L10 20 L0 0 L-10 -10 Z"
        valid = "M10 20 L100 20 L100 0 L0 0 Z"
        bent = "M6 20 L100 20 L100 0 L0 0 L6 12 Z"
        for draft, area in [(valid, 0), (bent, 16)]:
            edges, _ = partition(draft, Native(raw))
            results = contact_intrusions(edges, [neighbor, draft], 2)
            self.assertEqual(sum(r[2] for r in results), area)
