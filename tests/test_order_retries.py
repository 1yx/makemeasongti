import unittest

from shapely.geometry import Polygon, box

from engine.order_index import SequenceIndex
from engine.rejected_layout import signature
from engine.seam_review import audit, contact_risks, evidence, shared_edges, through


class OrderRetryTest(unittest.TestCase):
    def test_index_uses_shape_and_order(self):
        def model(d):
            return {
                "glyph": {
                    "strokes": [
                        {
                            "start": [0, 0],
                            "curveList": [{"command": "v", "parameterList": [d]}],
                        }
                    ]
                }
            }

        models = {"a": model(90), "b": model(91), "c": model(140)}
        keys = [(("竖", label, 0),) for label in models]
        index = SequenceIndex(
            {"models": models}, {key: [(key[0][1], 0)] for key in keys}
        )
        self.assertEqual(index[keys[0]], [("a", 0), ("b", 0)])
        self.assertEqual(index[keys[2]], [("c", 0)])
        self.assertFalse(index[(("横", "a", 0),)])

    def test_crossing_and_tip(self):
        bar = box(0, 90, 210, 110)
        stem = box(90, 0, 110, 200)
        self.assertTrue(through(bar, stem))
        self.assertFalse(list(contact_risks([bar, stem])))
        tip = box(90, 0, 110, 98)
        self.assertFalse(through(bar, tip))
        checks = [{"reason": ""}, {"reason": "原始错误"}]
        audit(checks, contact_risks([bar, tip]))
        self.assertEqual(
            checks,
            [
                {"reason": "非贯穿接触端重叠", "ownership_check": "非贯穿接触端重叠"},
                {"reason": "原始错误"},
            ],
        )
        self.assertIsNone(evidence(bar, bar.union(tip), [tip], bar))

    def test_shared_kink_and_clean_cut(self):
        left = Polygon([(0, 0), (25, 0), (30, 10), (25, 20), (0, 20)])
        ink = box(0, 0, 80, 20)
        right = ink.difference(left)
        self.assertEqual(len(shared_edges(left, right)), 1)
        self.assertTrue(list(contact_risks([left, right])))
        self.assertIsNone(evidence(left, ink, [right], left))
        a, b = box(0, 0, 40, 20), box(40, 0, 80, 20)
        self.assertFalse(list(contact_risks([a, b])))
        self.assertIsNotNone(evidence(a, ink, [b], a))

    def test_layout_veto_tracks_the_full_partition(self):
        a, b = box(0, 0, 40, 20), box(40, 0, 80, 20)
        self.assertEqual(signature([a, b]), signature([a.reverse(), b]))
        self.assertNotEqual(signature([a, b]), signature([b, a]))
        self.assertNotEqual(signature([a, b]), signature([a, box(41, 0, 80, 20)]))


class OperandPositionTest(unittest.TestCase):
    def test_complete_direct_operands_only(self):
        import json
        from pathlib import Path
        from engine.order_index import OperandPositions

        positions = OperandPositions(json.loads(Path("data/catalog.json").read_text()))
        self.assertTrue(positions.conflicts("乳", range(7), "浮", 3))
        self.assertTrue(positions.conflicts("浮", range(3,10), "乳", 0))
        self.assertFalse(positions.conflicts("浮", range(3,10), "俘", 2))
        self.assertFalse(positions.conflicts("乳", range(4), "浮", 3))
        self.assertFalse(positions.conflicts("乳", range(4,7), "浮", 7))
        self.assertTrue(positions.conflicts("丛", range(4), "众", 2))
        self.assertFalse(positions.conflicts("丛", range(4), "从", 0))

    def test_interleaved_target_and_contiguous_donor(self):
        from engine.order_index import OperandPositions
        models = {"a": {"glyph": {"strokes": [{},{}]}},
                  "b": {"glyph": {"strokes": [{}]}}}
        for c, children in (("x","ab"),("y","ba"),("z","ab")):
            models[c] = {"glyph": {"operator": "⿰", "operandList": list(children)}}
        models["x"]["glyph"]["order"] = [{"index":0,"strokes":1},{"index":1},{"index":0}]
        idx = OperandPositions({"models":models, "characters":{c:{"count":3} for c in "xyz"}})
        self.assertTrue(idx.conflicts("x", [0,2], "y", 1))
        self.assertFalse(idx.conflicts("x", [0,1], "y", 1))
        self.assertFalse(idx.conflicts("x", [0,2], "z", 0))
        self.assertFalse(idx.conflicts("y", [1,2], "x", 0))
