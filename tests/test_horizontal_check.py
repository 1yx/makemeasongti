import unittest

from bench.horizontal_ab import Native, partition
from bench.horizontal_check import bridge_info, check


class HorizontalCheckTests(unittest.TestCase):
    def test_native_corner_and_coverage_are_distinct(self):
        path = "M0 30 L90 30 L110 60 L160 20 Q150 0 130 0 L0 0 Z"
        edges, _ = partition(path, Native(path))
        stroke = {"path": path, "edges": [[s.wire() for s in e] for e in edges]}
        features = ["齐横", "无", "有", "无", "无"]
        self.assertEqual(check(stroke, features, 0.03)["third"][0], "符合")
        features[4] = "有"
        self.assertNotIn("third", check(stroke, features, 0.03))
        features[4] = "无"
        stroke["edges"][2][0][0] = "?"
        self.assertNotIn("third", check(stroke, features, 0.03))

    def test_registered_rail_does_not_hide_another_bridge(self):
        known = {"fontBugRail": True, "smooth": [None, None]}
        other = {
            "smooth": [False, True],
            "angles": [0.5, 0.0],
            "limits": {"angle": 0},
            "upper": False,
            "bridge": {"path": [[1, 2], [3, 2]]},
            "neighbor": 3,
        }
        self.assertEqual(bridge_info([known]), {})
        self.assertIn("bridge", bridge_info([known, other]))
        other["smooth"] = [None, None]
        self.assertEqual(bridge_info([known, other]), {"unknown": True})
