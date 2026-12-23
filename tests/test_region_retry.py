import unittest

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from engine.region_retry import local_candidates, patch_edges, swallowed_stems


class RegionalRetryTest(unittest.TestCase):
    def test_empty_neighbor_has_no_frame_seam(self):
        from shapely.geometry import GeometryCollection
        from engine.frame_repair import rejoin

        parts = [GeometryCollection(), box(20, 0, 70, 100)]
        self.assertEqual(list(rejoin(parts, {1}, ["横折", "竖"])), [])

    def test_patch_depends_on_extent_not_sampling(self):
        for n in (2, 48):
            points = [(0, 0), (90, 0), (90, 10), (50, 10)]
            points.extend(
                (50 - 10 * t / n, 10 + 6 * min(t, n - t) / n) for t in range(1, n)
            )
            points.extend([(40, 10), (0, 10)])
            self.assertTrue(
                any(
                    g.equals(box(0, 0, 90, 10)) for g, _ in patch_edges(Polygon(points))
                )
            )

    def test_shared_bump_returns_to_neighbor_without_ink_loss(self):
        bar = box(0, 0, 300, 30)
        stem = box(100, 30, 160, 200)
        patch = Polygon([(100, 30), (130, 40), (160, 30)])
        before = [bar.union(patch), stem.difference(patch)]
        trials = list(local_candidates(before, {0, 1}, ["横", "竖"]))
        self.assertTrue(
            any(a.equals(bar) and b.equals(stem) for _, (a, b), _ in trials)
        )
        for _, parts, _ in trials:
            self.assertTrue(unary_union(parts).equals(unary_union(before)))

    def test_unowned_bump_cannot_be_dropped(self):
        p = box(0, 0, 300, 30).union(Polygon([(100, 30), (130, 40), (160, 30)]))
        self.assertFalse(list(local_candidates([p], {0}, ["横"])))

    def test_duplicate_slot_recovers_real_crossing(self):
        stem = box(130, 0, 190, 230)
        bar = box(0, 90, 350, 120)
        dot = box(410, 0, 460, 55)
        parts = [bar.union(stem), dot, dot]
        [(_, changed)] = swallowed_stems(parts, {0, 1, 2}, ["横", "竖", "点"])
        self.assertTrue(changed[0].equals(bar))
        self.assertTrue(changed[1].equals(stem))
        self.assertEqual(changed[0].intersection(changed[1]).area, 1800)
        self.assertFalse(list(swallowed_stems(parts[:2], {0, 1}, ["横", "竖"])))

    def test_existing_crossing_is_never_clipped(self):
        parts = [box(0, 90, 350, 120), box(130, 0, 190, 230)]
        self.assertFalse(list(local_candidates(parts, {0, 1}, ["横", "竖"])))
