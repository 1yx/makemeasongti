import unittest
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from shapely.geometry import box

from songti.cut.projection import Projection
from songti.cut.regions import fallback
from songti.cut.retrieval import islands, transfer
from songti.cut.retrieval.spatial_retry import envelopes, relations
from songti.geometry import parse


def template():
    shape = parse("M 0 0 L 100 0 L 100 100 L 0 100 Z")
    return [shape], np.array([[0, 0], [100, 100]]), None


class IsolatedRegions(unittest.TestCase):
    def test_match_shape_and_holes_independently_of_the_box(self):
        rect = box(10, 70, 210, 180)
        self.assertTrue(islands.supports(rect, template()))
        self.assertFalse(islands.supports(rect.difference(box(40, 100, 60, 120)), template()))
        strips = box(10, 70, 15, 180).union(box(10, 70, 210, 75))
        self.assertFalse(islands.supports(strips, template()))
        self.assertFalse(islands.supports(rect, None))

    def test_shared_role_requires_native_ink_and_compatible_skeleton(self):
        slots = (0, 1)
        component = ("part", "⿺", 0)
        regions = {(0, 1): box(50, 50, 120, 200)}
        positions = SimpleNamespace(
            targets={("x", slots): component},
            sources={("y", 0, 2): component, ("z", 0, 2): ("part", "⿰", 0)},
        )
        model = SimpleNamespace(positions=positions)
        group = [[[10, 10], [10, 90]], [[90, 10], [90, 90]]]
        ab = relations(envelopes(group))
        ba = relations(envelopes(group[::-1]))
        covered = islands.supported_operand
        self.assertFalse(covered("x", slots, "y", 0))
        token = islands.region_ink.set(regions)
        self.addCleanup(islands.region_ink.reset, token)
        with (
            patch.object(islands, "active_library", return_value=model),
            patch.object(transfer, "donor", return_value=template()),
            patch.object(transfer, "target_relations", return_value=ab),
        ):
            self.assertTrue(covered("x", slots, "y", 0))
            self.assertFalse(covered("x", slots, "x", 0))
            self.assertFalse(covered("x", slots, "z", 0))
            self.assertFalse(covered("x", [0], "y", 0))
            with patch.object(transfer, "target_relations", side_effect=[ab, ba]):
                self.assertFalse(covered("x", slots, "y", 0))

    def test_failed_attempt_cannot_leave_later_layouts_in_retry_mode(self):
        area = box(0, 0, 90, 100)
        lib = SimpleNamespace(
            ink=lambda _: SimpleNamespace(shape=area),
            structures={"x": []},
            catalog={"models": {}},
        )
        previous = (transfer.lookup.get(), islands.region_ink.get())
        with (
            patch.object(fallback, "active_library", return_value=lib),
            patch.object(fallback, "seq", return_value=[("横",)]),
            patch.object(fallback, "detached_layout", return_value=[([0], area)]),
            patch.object(fallback, "attempt", side_effect=ValueError("no template")),
        ):
            self.assertIsNone(fallback.detached_retry("x"))
        self.assertEqual((transfer.lookup.get(), islands.region_ink.get()), previous)

    def test_registration_is_local_and_does_not_retain_unwarped_seams(self):
        left = np.array([[10, 10], [10, 60], [80, 60], [80, 10]], dtype=float)
        right = left + [300, 0]
        guide = np.array([[15, 35], [75, 35]], dtype=float)
        original = Projection(
            [[left], [right]], [guide, guide + [300, 0]], [], [left[:2]], {"test": 1}
        )
        baseline = [([0], box(10, 10, 80, 60)), ([1], box(310, 10, 380, 60))]
        other = [baseline[0], ([1], box(410, 10, 480, 60))]
        a = islands.align_islands(original, baseline)
        b = islands.align_islands(original, other)
        np.testing.assert_array_equal(a.paths[0][0], b.paths[0][0])
        np.testing.assert_array_equal(a.guides[0], b.guides[0])
        self.assertGreater(b.guides[1][:, 0].mean(), a.guides[1][:, 0].mean())
        self.assertEqual((b.cuts, b.locks), ([], {}))
        self.assertEqual(original.locks, {"test": 1})
        np.testing.assert_array_equal(original.paths[1][0], right)
        invalid = original._replace(paths=[[left, left], [right]])
        with self.assertRaisesRegex(ValueError, "single-ring"):
            islands.align_islands(invalid, baseline)
