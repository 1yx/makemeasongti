import unittest

import numpy as np
from shapely.geometry import MultiPolygon, box

from songti.cut.features.width_transition import band
from songti.cut.retrieval.components import operand_edges


class LayoutRecovery(unittest.TestCase):
    def test_disconnected_contact_cannot_prove_a_crossing(self):
        bar = box(0, 0, 100, 30)
        self.assertEqual(band(bar, 0), [0, 30])
        parts = MultiPolygon([bar, box(120, 0, 170, 30)])
        self.assertIsNone(band(parts, 0))
        self.assertIsNone(band(parts, 1))

    def test_narrow_middle_operand_cannot_reverse(self):
        grid = np.arange(0.0, 100.0, 5.0)
        # Mode 3 shifts both centers. A deep valley by the second center
        # can attract the first edge and leave no second candidate.
        projection = np.full_like(grid, 200.0)
        projection[[6, 9]] = [40, 0]
        for sizes in ((7, 1, 8), (13, 1, 11)):
            edges = operand_edges(0, 100, np.power(sizes, 0.52), grid, projection, 3)
            self.assertEqual(edges[0], 0)
            self.assertEqual(edges[-1], 100)
            self.assertTrue(all(np.diff(edges) > 0))

    def test_normal_valleys_and_sparse_raster(self):
        grid = np.arange(100.0)
        projection = np.full(100, 150.0)
        projection[[32, 65]] = 0
        self.assertEqual(operand_edges(0, 100, [1, 1, 1], grid, projection, 0), [0, 32, 65, 100])
        edges = operand_edges(90, 91, [10, 1, 9], grid, projection, 3)
        self.assertTrue(all(np.diff(edges) > 0))
