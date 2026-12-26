import unittest

import numpy as np
from shapely.geometry import Polygon, box

from songti.cut.assignment_quality import (
    assign_faces,
    audit_axes,
    reversed_axis,
    review_rank,
)


class AssignmentTests(unittest.TestCase):
    def setUp(self):
        self.horizontal = box(0, 80, 510, 110)
        self.vertical = box(220, 0, 285, 230)

    def test_grazing_projection_cannot_borrow_claimed_ink(self):
        scores = np.array([[0.5883, 0.0002, 0.2226]])
        owner = assign_faces(
            [self.vertical],
            [self.vertical, self.horizontal, self.horizontal],
            scores,
            0,
        )
        self.assertEqual(owner.tolist(), [[True, False, False]])

    def test_crossing_keeps_two_owners(self):
        joint = self.horizontal.intersection(self.vertical)
        owner = assign_faces([joint], [self.horizontal, self.vertical], np.array([[1.0, 1.0]]), 0)
        self.assertEqual(owner.tolist(), [[True, True]])

    def test_orientation_applies_to_complete_simple_strokes(self):
        a, b = self.horizontal, self.vertical
        self.assertTrue(reversed_axis("横", b, a))
        self.assertTrue(reversed_axis("竖", a, b))
        self.assertFalse(reversed_axis("横折", b, a))
        self.assertFalse(reversed_axis("竖", a.intersection(b), b))
        self.assertFalse(reversed_axis("横", a, a))
        self.assertFalse(reversed_axis("横", Polygon(), a))
        rows = audit_axes([{"name": "横", "reason": ""}], [b], [a])
        self.assertTrue(rows[0]["reason"])

    def test_failed_drafts_keep_stable_order_and_whole_geometry(self):
        a, b = self.horizontal, self.vertical

        def draft(p, reasons):
            rows = [{"name": "横", "reason": reason} for reason in reasons]
            return (([p, a], [a, a]), [], {"checks": rows, "passed": False})

        wrong = draft(b, ["整体差异", ""])
        partial = draft(a, ["局部差异", "笔身粗细异常"])
        best = draft(a, ["局部差异", ""])
        other = draft(a, ["整体差异", ""])
        self.assertLess(review_rank(partial), review_rank(wrong))
        self.assertIs(min([wrong, partial, best, other], key=review_rank), best)
        self.assertFalse(best[2]["passed"])

    def test_missing_stroke_never_beats_a_complete_review_candidate(self):
        a, b = self.horizontal, self.vertical

        def draft(parts, reasons):
            rows = [dict(name="横", reason=r) for r in reasons]
            return ((parts, [a, a]), [], {"checks": rows, "passed": False})

        missing = draft([a, Polygon()], ["", "空笔"])
        complete = draft([a, b], ["局部差异", "笔身主方向与笔名相反"])
        self.assertLess(review_rank(complete), review_rank(missing))
        self.assertFalse(complete[2]["passed"])
