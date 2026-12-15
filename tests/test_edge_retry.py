import sys
import unittest
from pathlib import Path
from shapely.geometry import box

sys.path.insert(0, str(Path("engine").resolve()))
from edge_retry import edge_failures


class RetryEvidence(unittest.TestCase):
    def test_detour_across_another_bar(self):
        upper = box(0, 400, 600, 430)
        lower = box(0, 180, 600, 210)
        shaft = box(300, 0, 360, 195)
        arm = box(300, 210, 360, 400)
        extra = box(0, 10, 50, 100)
        self.assertEqual(
            edge_failures([upper.union(arm), lower, shaft, extra]), {1, 2, 3}
        )
        self.assertFalse(edge_failures([upper, lower, box(300, 0, 360, 400), extra]))
        self.assertFalse(edge_failures([upper.union(arm), extra]))

    def test_smooth_crossing_and_endpoint(self):
        bar = box(0, 120, 500, 150)
        self.assertFalse(edge_failures([bar, box(240, 0, 310, 300)]))
        self.assertFalse(edge_failures([bar, box(240, 0, 310, 120)]))
