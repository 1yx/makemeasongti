import itertools
import unittest

import numpy as np
from shapely.geometry import box
from engine.quad_audit import (
    assignment,
    compare_lines,
    decide,
    measure_quad,
    apply_quad,
    topology,
)


class QuadAudit(unittest.TestCase):
    def setUp(self):
        self.lines = [
            [[50, 800], [850, 800]],
            [[150, 450], [700, 450]],
            [[470, 740], [470, 20]],
        ]
        self.polys = [
            box(40, 770, 860, 830),
            box(130, 420, 710, 490),
            box(430, 10, 510, 790),
        ]

    def check(self, lines):
        return measure_quad(dict(medians=lines), self.lines, None, self.polys)

    def test_assignment_optimal(self):
        rng = np.random.default_rng(2)
        for size in range(1, 7):
            for _ in range(4):
                a = rng.random((size, size))

                def total(p):
                    return sum(a[i, j] for i, j in enumerate(p))

                self.assertAlmostEqual(
                    total(assignment(a.tolist())),
                    min(map(total, itertools.permutations(range(size)))),
                )

    def test_invariance_and_swaps(self):
        lines = [(np.array(m) * 1.2 + 30).tolist() for m in self.lines]
        self.assertTrue(
            all(p["forward"] == 0 for p in compare_lines(lines, self.lines))
        )
        lines[0], lines[1] = lines[1], lines[0]
        rows = compare_lines(lines, self.lines)
        self.assertEqual([p["ref"] for p in rows], [2, 1, 3])
        self.assertFalse(any(p["cos"] < 0 for p in rows))
        self.assertIn("order", [i["axis"] for i in decide(self.check(lines))])

    def test_reverse_is_separate(self):
        m = self.check([self.lines[0][::-1], *self.lines[1:]])
        self.assertEqual([i["axis"] for i in decide(m)], ["direction", "structure"])
        self.assertFalse(any(i["block"] for i in decide(m)))

    def test_structural_counterexamples(self):
        short = self.check([[[50, 800], [180, 800]], *self.lines[1:]])
        self.assertTrue(any(i["strokes"] == [1] for i in decide(short)))
        foreign = self.check([[*self.lines[0], [470, 20]], *self.lines[1:]])
        v = dict(
            verdict="machine_pass",
            soft=[],
            reasons=[],
            blocking=[],
            suspect_strokes=[],
            stroke_checks=[],
        )
        apply_quad(dict(verdict=v), foreign)
        self.assertEqual(v["blocking"], ["quad_structure"])
        self.assertEqual(v["verdict"], "needs_review")

    def test_missing_and_count(self):
        m = measure_quad(dict(medians=self.lines), None, None, self.polys)
        self.assertEqual([i["axis"] for i in decide(m)], ["order", "structure"])
        for n in [self.lines[:2], self.lines + self.lines[:1]]:
            self.assertEqual(decide(self.check(n))[0]["axis"], "order")
        self.assertTrue(decide(self.check([[]]))[0]["block"])

    def test_topology(self):
        m = np.zeros((144, 144), np.uint8)
        m[68:75, 10:130] = 1
        m[10:130, 68:75] = 1
        self.assertEqual(topology(m), dict(parts=1, holes=0, ends=4, junctions=1))
        m[10:50, 10:50] = 1
        m[16:42, 16:42] = 0
        self.assertEqual(topology(m)["holes"], 1)
        self.assertEqual(topology(m)["parts"], 2)

    def test_retrace_inside_stroke(self):
        lines = [[*self.lines[0], [400, 800]], *self.lines[1:]]
        m = self.check(lines)
        self.assertEqual(m["retraced"], [1])
        self.assertFalse(m["outside"])
        self.assertTrue(any(i["strokes"] == [1] and not i["block"] for i in decide(m)))
