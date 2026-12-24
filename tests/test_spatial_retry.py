import unittest

import numpy as np
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from engine.joint_seam import solid
from engine.spatial_retry import bands, compatible, fill_missing, runs


class SpatialRecovery(unittest.TestCase):
    def test_dot_below_roof_is_not_a_roof_dot(self):
        expected = [
            np.array(a)
            for a in [[(50, 100), (60, 85)], [(10, 80), (98, 80)], [(10, 80), (0, 0)]]
        ]
        self.assertTrue(compatible(expected, [a * 5 + 90 for a in expected]))
        self.assertFalse(compatible(expected, [expected[0] - [0, 80], *expected[1:]]))

    def test_nested_repeats_and_interleaving_ignore_character_identity(self):
        for name in ["奭", "甲"]:
            atoms = [{"path": [name + "[0]", "outer"]}]
            for index in (0, 1):
                atoms.extend([{"path": [name + "[1]", f"inner[{index}]", "bar"]}] * 2)
            atoms.extend([atoms[0], atoms[0]])
            self.assertEqual(list(runs([1, 2, 3, 4], atoms)), [[1, 2], [3, 4]])
            self.assertEqual(list(runs([0, 5, 6], atoms)), [[0], [5, 6]])

    def test_crossed_rows_stay_distinct_from_adjacent_column(self):
        shape = unary_union(
            [box(0, 100, 300, 130), box(110, 0, 165, 220), box(480, 100, 780, 130)]
        )
        self.assertEqual(bands(shape), [(130, 0, 300), (130, 480, 780)])

    def test_missing_branch_requires_connected_disjoint_repartition(self):
        stem, branch = box(0, 0, 60, 320), box(60, 120, 220, 180)
        ink = stem.union(branch)
        guides = [np.array([[30, 310], [30, 10]]), np.array([[65, 150], [215, 150]])]
        for cells in [[stem, branch], [ink]]:
            result = ([ink, Polygon()], [stem, branch], guides, [], {}, cells, ink)
            options = list(fill_missing(result))
            self.assertTrue(options)
            first, second = options[0][0]
            self.assertTrue(first.equals(stem) and second.equals(branch))
            self.assertTrue(solid(first) and solid(second))
            self.assertEqual(first.intersection(second).area, 0)
            self.assertTrue(first.union(second).equals(ink))
        guides[1] += [300, 0]
        self.assertEqual(list(fill_missing(result)), [])

    def test_duplicate_guide_cannot_create_a_second_stroke(self):
        p = box(0, 0, 60, 300)
        guide = np.array([[30, 10], [30, 290]])
        self.assertEqual(
            list(
                fill_missing(([p, Polygon()], [p, p], [guide, guide], [], {}, [p], p))
            ),
            [],
        )


class RevisionTests(unittest.TestCase):
    def test_only_known_new_modules_can_be_inserted_in_round_seven(self):
        import dual_rounds as dual

        modules = sorted((dual.root / "engine").glob("*.py"))
        modules += sorted((dual.root / "engine").glob("*.mjs"))
        names = [p.name for p in modules]
        old_names = [n for n in names if n not in {"pie_audit.py", "spatial_retry.py"}]
        old = dict(rules="r", seeds={}, kai="k", inputs=["input"] * 4 + old_names)
        new = dict(old, inputs=["input"] * 4 + names)
        self.assertEqual(dual.check_refresh(old, new, revised=True), [])
        with self.assertRaises(ValueError):
            dual.check_refresh(old, new)
        new["inputs"][4 + names.index("transfer.py")] = "unexpected change"
        with self.assertRaises(ValueError):
            dual.check_refresh(old, new, revised=True)
