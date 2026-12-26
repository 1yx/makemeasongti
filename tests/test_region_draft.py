import unittest
from unittest.mock import patch

import numpy as np
from shapely.geometry import Polygon, box

from songti.cut.assignment_quality import complete_partition, region_draft
from songti.cut.recovery import search_regions


class RegionDraft(unittest.TestCase):
    def setUp(self):
        self.parts = [box(0, 30, 130, 50), box(60, 0, 80, 100)]
        self.guides = [np.array([[0, 40], [130, 40]]), np.array([[70, 0], [70, 100]])]
        self.ink = self.parts[0].union(self.parts[1])

    def trial(self, issues=1, *, parts=None, guides=None, ink=None):
        result = (
            self.parts if parts is None else parts,
            self.parts,
            self.guides if guides is None else guides,
            [],
            {},
            [],
            self.ink if ink is None else ink,
        )
        checks = [
            dict(name=name, stroke=i, reason="形状待核" if i <= issues else "")
            for i, name in enumerate(("横", "竖"), 1)
        ]
        return result, [], dict(checks=checks)

    def test_complete_candidate_keeps_its_own_unresolved_slots(self):
        partial = self.trial(1, parts=[self.parts[0], Polygon()])
        flagged = self.trial(2)
        best = self.trial(1)
        result, log, proof = region_draft([partial, flagged, best, self.trial(1)])
        self.assertIs(result, best[0])
        self.assertIs(log, best[1])
        self.assertEqual(proof["checks"], best[2]["checks"])
        self.assertEqual(proof["retrieval"], "region-draft")
        self.assertFalse(proof["passed"])
        self.assertNotIn("passed", best[2])

    def test_empty_broken_repeated_and_uncovered_strokes_cannot_stand_in(self):
        bar, stem = self.parts
        for malformed in [
            self.trial(parts=[bar, Polygon()]),
            self.trial(parts=[bar, stem.union(box(150, 1, 155, 6))]),
            self.trial(parts=[bar, stem.difference(box(62, 38, 67, 43))]),
            self.trial(parts=[bar, bar], ink=bar),
            self.trial(parts=[bar, bar.intersection(stem)], ink=bar),
            self.trial(ink=self.ink.union(box(150, 1, 155, 6))),
            self.trial(ink=bar),
        ]:
            self.assertFalse(complete_partition(malformed[0]))
            self.assertIsNone(region_draft([malformed]))
        self.assertIsNone(region_draft([self.trial(0)]))

    def test_missing_collapsed_or_invalid_guides_are_rejected(self):
        for guide in [[], [[0, 0]], [[1, 0], [1, 0]], [1, 2], [[0, 0], [np.nan, 9]]]:
            self.assertIsNone(region_draft([self.trial(guides=[self.guides[0], guide])]))
        self.assertIsNone(region_draft([self.trial(guides=self.guides[:1])]))

    def test_failed_deep_search_only_offers_a_draft_on_request(self):
        result, log, proof = self.trial()
        with (
            patch("songti.cut.recovery.attempt", return_value=result),
            patch("songti.cut.recovery.refine", return_value=(result, log)),
            patch("songti.cut.recovery.group_checks", return_value=proof["checks"]),
            patch("songti.cut.recovery.active_library"),
            patch(
                "songti.cut.regions.region_retry.recover", return_value=(result, proof["checks"])
            ),
        ):
            self.assertIsNone(search_regions("十", {}))
            retained = search_regions("十", {}, keep_draft=True)
        self.assertIs(retained[0], result)
        self.assertFalse(retained[2]["passed"])
        self.assertEqual(retained[2]["checks"][0]["reason"], "形状待核")
