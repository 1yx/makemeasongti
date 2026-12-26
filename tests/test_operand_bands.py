"""Separate ink components constrain matching only when the geometry agrees."""

import unittest
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from shapely.geometry import box
from shapely.ops import unary_union

from songti.cut.retrieval.bands import operand_blocks
from songti.cut.retrieval.pairing import pair_regions


def fixture(label="root", operator="⿱"):
    groups = [f"{label}[0]", f"{label}[1]"]
    models = {
        label: dict(glyph=dict(operator=operator, operandList=["group", "mark"])),
        "group": dict(glyph=dict(operator="⿲", operandList=["mark"] * 3)),
        "mark": dict(glyph=dict()),
    }
    atoms = [dict(path=[groups[0], f"group[{j}]"]) for j in range(3)] + [dict(path=[groups[1]])]
    parts = [
        box(100, 20, 810, 150),
        box(650, 300, 800, 620),
        box(100, 340, 250, 680),
        box(405, 310, 560, 650),
    ]
    return models, atoms, parts


class DetachedBands(unittest.TestCase):
    def test_mixed_vertical_and_horizontal_layout_preserves_input_column_ids(self):
        for label in ("example", "unrelated"):
            models, atoms, parts = fixture(label)
            for columns in ([0, 1, 2, 3], [2, 1, 3, 0]):
                shapes = [parts[i] for i in columns]
                result = list(operand_blocks(label, atoms, models, unary_union(shapes), shapes))
                self.assertEqual([a for a, b in result], [[0], [1], [2], [3]])
                self.assertEqual([columns[j] for a, b in result for j in b], [2, 3, 1, 0])

    def test_no_split_for_incomplete_paths_or_enclosures(self):
        for op in ("⿱", "⿺"):
            models, atoms, parts = fixture(operator=op)
            if op == "⿱":
                atoms[1]["path"] = []
            blocks = list(operand_blocks("root", atoms, models, unary_union(parts), parts))
            self.assertEqual(len(blocks), 1)
            self.assertEqual(sorted(blocks[0][1]), list(range(4)))

    def test_component_cannot_be_divided_between_structural_bands(self):
        models, atoms, parts = fixture()
        parts[0] = box(100, 20, 810, 320)
        result = list(operand_blocks("root", atoms, models, unary_union(parts), parts))
        self.assertEqual(len(result), 1)

    def test_preserve_pairs_when_a_centroid_is_covered_by_another_band(self):
        models, atoms, parts = fixture()
        for bottom, expected in [(120, 4), (220, 1)]:
            parts[0] = box(8, bottom, 95, 430)
            result = list(operand_blocks("root", atoms, models, unary_union(parts), parts))
            self.assertEqual(len(result), expected)

    def test_no_restriction_with_unrepresented_ink(self):
        models, atoms, parts = fixture()
        ink = unary_union([*parts, box(30, 680, 50, 730)])
        self.assertEqual(
            list(operand_blocks("root", atoms, models, ink, parts)), [([0, 1, 2, 3], [0, 1, 2, 3])]
        )

    def test_missing_template_uses_a_directed_guide_without_substitution(self):
        poly = box(50, 120, 535, 175)
        atom = dict(path=[], points=[[100, 50], [0, 50]])
        for key in ("x", "y"):
            library = SimpleNamespace(
                ink=lambda _: SimpleNamespace(shape=poly),
                structures={key: [atom]},
                catalog={"models": {}},
            )
            with (
                patch("songti.cut.retrieval.pairing.active_library", return_value=library),
                patch("songti.cut.retrieval.pairing.choices", return_value=[]),
                patch("songti.cut.retrieval.pairing.seq", return_value=[("example",)]),
                patch("songti.cut.retrieval.pairing.pick", side_effect=AssertionError),
            ):
                parts, priors, lines, matches, *_ = pair_regions(key, [poly], {}, [poly])
            self.assertEqual(parts, [poly])
            self.assertGreater(priors[0].area, 0)
            self.assertTrue(np.isfinite(lines[0]).all())
            self.assertGreater(lines[0][0][0], lines[0][-1][0])
            self.assertEqual(matches[0]["slots"], [1])
            self.assertEqual(matches[0]["char"], "骨架")
