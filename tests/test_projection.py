import unittest
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from shapely.geometry import box

from songti.cut.projection import ProjectionMode as Mode
from songti.cut.projection import raster, region_mask
from songti.cut.retrieval import skeleton_projection, transfer


class ProjectionTests(unittest.TestCase):
    def test_mode_numbers_stay_compatible_with_saved_traces(self):
        self.assertEqual([m.value for m in Mode], list(range(12)))
        self.assertEqual([m.value for m in Mode if m.uses_guides], [8, 9, 10, 11])

    def test_zero_height_or_width_centers_only_the_collapsed_axis(self):
        frame = np.array([[10, 20], [90, 120]], dtype=float)
        with np.errstate(invalid="raise", divide="raise"):
            for points, expected in [
                ([[5, 1], [0, 1]], [[90, 70], [10, 70]]),
                ([[3, 2], [3, 6]], [[50, 20], [50, 120]]),
                ([[5, 4], [5, 4]], [[50, 70], [50, 70]]),
                ([[2, 5], [4, 3], [6, 7]], [[10, 70], [50, 20], [90, 120]]),
            ]:
                points = np.array(points, dtype=float)
                fitted = transfer.fit(points, transfer.box(points), frame)
                np.testing.assert_array_equal(fitted, expected)

    def test_single_axis_guides_preserve_direction_in_all_modes(self):
        for name, points, ink, along in [
            ("横", [[0, 7], [30, 7]], box(20, 400, 100, 420), 0),
            ("竖", [[5, 20], [5, 0]], box(100, 400, 120, 470), 1),
        ]:
            spec = SimpleNamespace(shape=ink, mask=region_mask(ink))
            source = SimpleNamespace(
                ink=lambda _, spec=spec: spec,
                structures={"sample": [{"points": points}]},
                sequences={"sample": [(name,)]},
            )
            with (
                patch.object(skeleton_projection, "active_library", return_value=source),
                patch.object(transfer, "active_library", return_value=source),
                np.errstate(invalid="raise", divide="raise"),
            ):
                for mode in (Mode.GUIDES, Mode.INSET_GUIDES, Mode.MASS):
                    result = skeleton_projection.project_guides("sample", mode)
                    guide = result.guides[0]
                    self.assertTrue(np.isfinite(guide).all())
                    self.assertTrue(np.isfinite(result.paths[0][0]).all())
                    self.assertGreater(
                        (guide[1, along] - guide[0, along]) * (points[1][along] - points[0][along]),
                        0,
                    )

    def test_empty_ink_cannot_produce_a_mass_alignment(self):
        vertices = np.array([[10, 10], [10, 80], [80, 80], [80, 10]], dtype=float)
        blank = np.zeros_like(raster([vertices]))
        with self.assertRaisesRegex(ValueError, "empty mask"):
            skeleton_projection.register_mass(blank, [[vertices]], [vertices[:2]])

    def test_region_mask_preserves_counters_and_detached_ink(self):
        region = (
            box(20, 20, 200, 200).difference(box(50, 50, 150, 150)).union(box(400, 400, 500, 500))
        )
        bitmap = region_mask(region)
        for x, y, expected in [(100, 100, 0), (30, 30, 255), (450, 450, 255), (300, 300, 0)]:
            self.assertEqual(bitmap[round((y + 110) * 0.375), round(x * 0.375)], expected)
