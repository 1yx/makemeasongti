import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from shapely.geometry import box, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path("engine").resolve()))
from ownership import inspect
from shape_guard import (
    apply_shape_verdict,
    encode,
    inspect_shapes,
    load_bank,
    model,
    save_bank,
)


class StrokeShape(unittest.TestCase):
    def test_crossing_preserves_a_curved_edge(self):
        pie = Polygon([(0, 0), (50, 0), (200, 300), (215, 330), (345, 600), (275, 600)])
        wing = Polygon([(200, 300), (215, 330), (400, 330), (400, 300)])
        stem = box(400, 80, 460, 580)
        bar = box(460, 300, 760, 330)
        source = [pie.union(wing), bar, stem]
        names = ["撇", "横", "竖"]
        repaired, hits = inspect(names, source, apply=True)
        self.assertTrue(hits)
        self.assertTrue(repaired[0].equals(pie))
        self.assertTrue(repaired[1].equals(wing.union(box(400, 300, 760, 330))))
        self.assertTrue(unary_union(source).equals(unary_union(repaired)))
        self.assertFalse(inspect(names, repaired)[1])
        # An uncovered gap forbids bridging.
        self.assertFalse(inspect(names, [source[0], bar, box(410, 80, 460, 580)])[1])

    def test_unsupported_and_rare(self):
        bank = model({"钩": [("甲", 1, *encode(box(0, 0, 40, 400)))]})
        rows = inspect_shapes(
            ["钩", "撇"], [box(0, 0, 300, 20), box(0, 0, 20, 100)], bank
        )
        self.assertFalse(any(r["suspect"] for r in rows))
        self.assertNotIn("distance", rows[1])

    def test_shape_distance_and_review(self):
        samples = [("甲", i, *encode(box(0, 0, 500, 30))) for i in range(1, 40)]
        banks = model({"横": samples})
        rows = inspect_shapes(
            ["横", "横"],
            [box(80, 90, 580, 120), box(0, 0, 35, 600).union(box(0, 0, 300, 30))],
            banks,
        )
        self.assertLess(rows[0]["distance"], 0.001)
        self.assertTrue(rows[1]["suspect"])
        qa = dict(
            verdict=dict(
                stroke_checks=[], blocking=[], soft=[], reasons=[], suspect_strokes=[]
            )
        )
        apply_shape_verdict(qa, rows)
        self.assertEqual(qa["verdict"]["suspect_strokes"], [2])
        self.assertEqual(qa["verdict"]["verdict"], "needs_review")
        self.assertEqual(qa["verdict"]["blocking"], [])

    def test_holdout_binding(self):
        with (
            tempfile.TemporaryDirectory() as folder,
            patch(
                "shape_guard.train",
                return_value={"撇": [("外", 1, *encode(box(0, 0, 60, 300)))]},
            ) as training,
        ):
            path = Path(folder) / "samples.npz"
            save_bank(path, "一乙")
            training.assert_called_once_with(set("一乙"))
            with patch.dict(os.environ, SHAPE_BANK=str(path), TARGETS="一乙"):
                self.assertIn("撇", load_bank())
                os.environ["TARGETS"] = "外"
                with self.assertRaises(ValueError):
                    load_bank()

    def test_disconnected_even_without_reference(self):
        p = box(10, 0, 80, 300)
        self.assertTrue(
            inspect_shapes(["新"], [p.union(box(90, 0, 120, 50))], {})[0]["suspect"]
        )
        self.assertFalse(
            inspect_shapes(["新"], [p.union(box(90, 0, 91, 1))], {})[0]["suspect"]
        )

    def test_wrong_cut_across_neighbour(self):
        bar = box(0, 300, 500, 330)
        tab = box(175, 200, 220, 300)
        tail = box(175, 0, 220, 200)
        source = [bar.union(tab), tail]
        names = ["横折", "竖"]
        repaired, hits = inspect(names, source, apply=True)
        self.assertTrue(hits)
        self.assertTrue(repaired[0].equals(bar))
        self.assertTrue(repaired[1].equals(tail.union(tab)))
        self.assertFalse(inspect(names, repaired)[1])
        # Touching only one continuous edge is not enough.
        self.assertFalse(inspect(names, [bar.union(tab), box(175, 0, 245, 200)])[1])

    def test_cap_skips_intermediate_slot(self):
        a, b = (200, 300), (280, 360)
        body = Polygon(
            [(0, 150), a, b, (480, 510), (480, 460), (260, 295), (200, 250), (0, 100)]
        )
        tab = Polygon([a, (200, 370), b])
        stem = Polygon([(200, 0), (200, 250), (260, 295), (260, 0)])
        source = [body.union(tab), box(570, 200, 630, 250), stem]
        names = ["撇", "平撇", "竖弯钩"]
        repaired, hits = inspect(names, source, apply=True)
        self.assertEqual(hits[0]["strokes"], [1, 3])
        self.assertTrue(repaired[0].equals(body))
        self.assertTrue(repaired[2].covers(tab))
        self.assertTrue(unary_union(source).equals(unary_union(repaired)))
        self.assertFalse(inspect(names, repaired)[1])
