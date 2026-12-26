"""Synthetic, rescaled and permuted ink checks. No font assets needed."""

from itertools import permutations
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import numpy as np
from shapely.geometry import Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from songti.cut.mesh import outline_path
from songti.cut.projection import Ink
from songti.cut.regions.continuity import partitions, through_strokes
from songti.cut.retrieval.pairing import assignment, pair_regions
from songti.files import filename, write


def original(parts, char):
    outlines = unary_union(parts)
    shapes = list(getattr(outlines, "geoms", [outlines]))
    ink = " ".join(outline_path(orient(shape, sign=-1.0)) for shape in shapes)
    with TemporaryDirectory() as temp:
        folder = Path(temp)
        write(folder / filename(char), dict(char=char, path=ink))
        return Ink.load(folder, char)


class NativeContinuity(TestCase):
    def test_crossing_shares_the_centre_and_ignores_identifier_and_unrelated_dot(self):
        bar = box(150, 400, 800, 430)
        stem = box(420, 200, 481, 710)
        for char, extra in (("甲", []), ("乙", [box(700, 630, 750, 680)])):
            expected = [bar, stem, *extra]
            ink = original(expected, char)
            candidates = list(partitions(ink, len(expected)))
            self.assertTrue(candidates)
            for parts, _, _ in candidates:
                self.assertTrue(all(any(part.equals(g) for g in parts) for part in expected))
                self.assertTrue(unary_union(parts).equals(ink.shape))
            self.assertFalse(list(partitions(ink, len(expected) + 1)))

    def test_two_adjacent_crossings_share_the_same_horizontal(self):
        expected = [box(20, 200, 580, 235), box(140, 80, 190, 430), box(360, 90, 410, 422)]
        trial = next(partitions(original(expected, "丙"), 3))
        self.assertTrue(all(any(part.equals(g) for g in trial[0]) for part in expected))

    def test_tee_joint_does_not_borrow_ink_from_a_bar(self):
        bar = box(40, 300, 508, 333)
        stem = box(241, 60, 300, 300)
        parts, _, _ = next(partitions(original([bar, stem], "丁"), 2))
        self.assertTrue(parts[0].touches(parts[1]))
        self.assertTrue(any(p.equals(stem) for p in parts))

    def test_bent_terminal_stays_on_the_same_stroke(self):
        # With no continuing right edge, this is a turn, not a tee.
        part = box(120, 310, 420, 340).union(box(381, 120, 420, 310))
        self.assertFalse(list(partitions(original([part], "戊"), 2)))

    def test_counter_cannot_be_hidden_by_one_outline(self):
        ring = box(20, 30, 610, 750).difference(box(100, 120, 500, 624))
        self.assertFalse(list(partitions(original([ring], "己"), 1)))

    def test_no_crossing_without_four_arms(self):
        mid = box(50, 50, 70, 70)
        self.assertIsNone(through_strokes([mid, box(0, 50, 50, 70), box(50, 0, 70, 50)], {0}))
        tri = Polygon([(0, 0), (25, 15), (20, 30)])
        self.assertIsNone(through_strokes([tri], {0}))

    def test_receding_edges_at_a_short_neck(self):
        left = Polygon([(100, 150), (240, 150), (300, 200), (300, 220), (240, 270), (100, 270)])
        right = Polygon([(300, 200), (360, 150), (500, 150), (500, 270), (360, 270), (300, 220)])
        for factor in (0.85, 1.0, 1.2):
            with self.subTest(scale=factor):
                shapes = [Polygon(np.array(p.exterior.coords) * factor) for p in (left, right)]
                ink = original(shapes, "甲")
                proposal = next(partitions(ink, 2))
                for expected in shapes:
                    self.assertTrue(
                        any(expected.symmetric_difference(p).area < 1e-5 for p in proposal[0])
                    )
                self.assertTrue(unary_union(proposal[0]).equals(ink.shape))

    def test_contacts_with_equal_alignment_can_be_reconsidered_individually(self):
        bar = box(100, 400, 800, 430)
        stems = [box(x, 70, x + 55, 400) for x in (200, 400, 600)]
        ink = original([bar, *stems], "甲")
        candidates = list(partitions(ink, 3))
        self.assertTrue(candidates)
        for parts, edges, _ in candidates:
            self.assertEqual(len(parts), 3)
            self.assertEqual(set(edges.values()), {"contact"})
            self.assertTrue(unary_union(parts).equals(ink.shape))

    def test_no_reassignment_can_bridge_whitespace_or_erase_a_crossing(self):
        a, b = box(100, 140, 160, 220), box(182, 140, 242, 220)
        self.assertFalse(list(partitions(original([a, b], "乙"), 1)))
        bar, stem = box(100, 400, 800, 430), box(400, 70, 455, 680)
        ink = original([bar, stem], "丙")
        self.assertFalse(list(partitions(ink, 3)))
        self.assertFalse(list(partitions(ink, 4)))

    def test_a_cleft_can_end_at_a_bar_without_cutting_the_shared_core(self):
        # Both arms of the fork fan down and out. No stroke name is known here.
        bar = box(90, 540, 780, 570)
        stem = Polygon(
            [
                (400, 720),
                (465, 720),
                (465, 460),
                (500, 260),
                (711, 80),
                (702, 28),
                (520, 150),
                (474, 243),
                (450, 360),
                (422, 230),
                (255, 90),
                (118, 30),
                (112, 74),
                (294, 187),
                (380, 289),
                (400, 420),
            ]
        )
        for sign in (-1, 1):
            fork = Polygon((435 + sign * (x - 435), y) for x, y in stem.exterior.coords)
            ink = original([bar, fork], "丁")
            cuts = list(partitions(ink, 3))
            self.assertTrue(cuts)
            for pieces, _, _ in cuts:
                self.assertTrue(any(bar.equals(p) for p in pieces))
                self.assertTrue(all(p.area > 1000 for p in pieces))
                self.assertTrue(unary_union(pieces).equals(ink.shape))

    def test_no_assignment_if_guide_count_disagrees(self):
        with patch("songti.cut.retrieval.pairing.active_library") as lib:
            lib.return_value.structures = {"庚": [dict(points=[[1, 2], [3, 4]])]}
            with self.assertRaisesRegex(ValueError, "guides"):
                pair_regions("庚", [], {}, [])


class Assignment(TestCase):
    def test_unique_alternative_beats_local_best(self):
        cost = np.array([[1.0, 3.0], [1.0, np.inf]])
        self.assertEqual(list(assignment(cost)), [1, 0])

    def test_minimum_matches_enumeration_under_permutation_and_ties(self):
        rng = np.random.default_rng(248)
        for n in range(1, 7):
            for _ in range(7):
                cost = rng.integers(0, 8, (n, n)).astype(float)
                cost[np.triu_indices(n, k=2)] = np.inf
                cost = rng.permutation(cost, axis=1)
                actual = assignment(cost)

                def total(order, cost=cost):
                    return sum(cost[i, j] for i, j in enumerate(order))

                self.assertEqual(sorted(actual), list(range(n)))
                self.assertEqual(total(actual), min(map(total, permutations(range(n)))))
                self.assertEqual(list(actual), list(assignment(cost)))

    def test_refuses_incomplete_or_undefined_costs(self):
        for matrix in [
            np.zeros((1, 3)),
            np.array([[np.nan]]),
            np.array([[1, np.inf], [2, np.inf]]),
        ]:
            with self.assertRaises(ValueError):
                assignment(matrix)
