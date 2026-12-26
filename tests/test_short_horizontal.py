import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from bench.horizontal_vectors import Segment, edge_segments
from bench.short_horizontal import (
    analyze,
    calibrate,
    controls,
    distribution,
    measure_edge,
    references,
    split,
)
from engine.admission import digest
from engine.outlines import parse


class ShortHorizontalStudy(unittest.TestCase):
    def setUp(self):
        path = "M 0 30 L 195 30 L 225 62 Q 254 41 280 16 Q 276 0 260 0 L 0 0 Z"
        self.p = parse(path)[0][0]

    def test_clockwise_partition_preserves_contour(self):
        for p in (self.p, self.p[::-1], np.roll(self.p, 3, axis=0)):
            parts = split(p)
            np.testing.assert_array_equal(np.vstack([a[:-1] for a in parts]), self.p)
            self.assertEqual(len(parts), 6)
            self.assertTrue(analyze(p, max_bow=0.025)["ok"])

    def test_scale_and_extra_samples(self):
        p = np.vstack(
            [np.linspace(self.p[0], self.p[1], 250, endpoint=False), self.p[1:]]
        )
        for scale in (0.2, 1, 4):
            result = analyze(np.roll(p, -130, axis=0) * scale + 100, max_bow=0.025)
            self.assertTrue(result["ok"])
            self.assertLess(result["edges"][3]["fraction"], 0.003)

    def test_local_failures_and_missing_ink_blind_spot(self):
        cases = controls(analyze(self.p, max_bow=0.025))
        failed = {
            c["kind"]: [i for i, edge in enumerate(c["edges"], 1) if not edge["ok"]]
            for c in cases
        }
        self.assertEqual(
            failed, {"slant": [], "notch": [1], "burr": [5], "bevel": [4], "short": []}
        )

    def test_whole_bow_allows_lines_but_not_inward_or_overbent_flanks(self):
        edge = analyze(self.p, max_bow=0.025)["edges"][2]
        self.assertTrue(0.01 < edge["bow"] < 0.03)
        self.assertFalse(analyze(self.p, max_bow=0.01)["ok"])
        self.assertAlmostEqual(
            analyze(3 * self.p, max_bow=0.025)["edges"][2]["bow"], edge["bow"]
        )
        for command, expected in [
            ("L", True),
            ("Q 252.5 39", True),
            ("Q 251 37", False),
            ("Q 256 44", False),
        ]:
            path = f"M 0 30 L 195 30 L 225 62 {command} 280 16 Q 276 0 260 0 L 0 0 Z"
            e = analyze(parse(path)[0][0], max_bow=0.025, path=path)["edges"][2]
            self.assertEqual(e["ok"], expected)
            self.assertEqual(e["lineOK"], expected)

    def test_smooth_multicurve_is_independent_of_rail_width(self):
        # 井-2, including the zero initial derivative of the first Q.
        path = (
            "M 896 402.432 Q 896 402.432 911.872 389.632 "
            "Q 927.744 376.832 949.76 358.912 Q 971.776 340.992 989.184 323.584 Z"
        )
        flank = parse(path)[0][0]
        segments = edge_segments(path, flank)
        for width in (29.696, 10):
            edge = measure_edge(2, flank, width, 0.02734, segments=segments)
            self.assertEqual(edge["segments"], 3)
            self.assertAlmostEqual(edge["maxTurn"], 0)
            self.assertAlmostEqual(edge["bow"], 0.01324321228)
            self.assertTrue(edge["ok"])
        self.assertFalse(measure_edge(2, flank, 30, 0.01)["ok"])
        flat = measure_edge(2, flank.round(5), 30, 0.02734)
        self.assertTrue(flat["ok"])
        self.assertEqual(flat["segments"], 3)
        flank[25, 1] += 0.1
        self.assertFalse(measure_edge(2, flank, 30, 0.02734)["ok"])

    def test_tangent_jump_even_with_small_whole_bow(self):
        points = np.array([[0, 100], [50, 51], [100, 0]])
        edge = measure_edge(2, points, 30, 0.03)
        self.assertLess(edge["bow"], 0.03)
        self.assertFalse(edge["smooth"])
        self.assertFalse(edge["ok"])
        # Each Q is almost straight, but they meet at a corner.
        pieces = [Segment(100j, 50 + 51j, 25 + 76j), Segment(50 + 51j, 100, 75 + 24j)]
        self.assertFalse(measure_edge(2, points, 30, 0.03, segments=pieces)["ok"])
        with self.assertRaises(ValueError):
            measure_edge(
                2, points, 30, 0.03, segments=[pieces[0], Segment(51 + 51j, 100)]
            )

    def test_no_serif_or_invalid_ring(self):
        for p in ([[0, 0], [0, 1], [2, 1], [2, 0]], [[0, 0], [2, 1], [0, 1], [2, 0]]):
            with self.assertRaises(ValueError):
                split(p)

    def test_only_verified_uncovered_serif_tails_outside_cohort(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for sub in ["detail", "glyphs"]:
                (root / sub).mkdir()
            entry = {"state": "通过", "folder": folder}
            (root / "results.json").write_text(
                json.dumps({"甲": entry, "乙": entry, "丙": {"state": "待复核"}})
            )
            raw = json.dumps({"strokes": list("ABCDE")}).encode()
            glyph = root / "glyphs/甲.json"
            glyph.write_bytes(raw)
            checks = [
                {
                    "stroke": i,
                    "name": name,
                    "features": ["齐横", "无", serif, head, tail],
                }
                for i, (name, serif, head, tail) in enumerate(
                    ["横有无无", "横有有无", "横无无无", "横有无有", "提有无无"], 1
                )
            ]
            qa = {
                "verdict": {"verdict": "machine_pass", "glyph_sha256": digest(raw)},
                "shape_checks": checks,
            }
            (root / "detail/甲-qa.json").write_text(json.dumps(qa))
            self.assertEqual(
                list(references(root, {"乙"})), [("甲", 1, "A"), ("甲", 2, "B")]
            )
            glyph.write_bytes(raw + b" ")
            with self.assertRaises(ValueError):
                list(references(root, {"乙"}))

    def test_bow_estimate_filters_insufficient_geometry(self):
        def path(delta):
            return f"M 0 30 L 195 30 L 225 62 Q {252.5 + delta} {39 + delta} 280 16 Q 276 0 260 0 L 0 0 Z"

        samples = [
            ("甲", i, path(d)) for i, d in enumerate([1, 1.5, 2, 2.5, 3, 3.5, 4], 1)
        ]
        samples.extend(
            [
                ("乙", 1, path(0)),
                ("乙", 2, path(2).replace("Q 254.5 41", "L 255 42 L")),
                ("乙", 3, ""),
                ("乙", 4, path(2).replace("Q 254.5 41", "L 255 42 L 253 39 L")),
            ]
        )
        stats = calibrate(samples)
        self.assertEqual(
            (stats["used"], stats["nonpositive"], stats["poor"], stats["invalid"]),
            (7, 1, 1, 2),
        )
        expected = distribution(
            [i * 101 / (2 * (55**2 + 46**2)) for i in [1, 1.5, 2, 2.5, 3, 3.5, 4]]
        )
        self.assertAlmostEqual(stats["upper"], expected["upper"], places=5)
        self.assertAlmostEqual(distribution([1, 2, 3, 4, 100])["upper"], 10)
        with self.assertRaises(ValueError):
            calibrate([])
