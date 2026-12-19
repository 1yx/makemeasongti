import unittest
from pathlib import Path
from types import SimpleNamespace

from shapely.geometry import box
from bench.strict_ids import Operand, confirmed, prepare, independent_parts
from engine.admission import read
from engine.outlines import parse, shape


class StrictIds(unittest.TestCase):
    def test_direct_operand_requires_same_position_and_all_axes(self):
        sequence = [("横", "二", 0), ("横", "二", 1), ("竖", "下", 2)]
        expected = [["齐横", "无", "有", "无", "无"]]*2 + [["垂竖", "弧", "有", "无", "无"]]
        # The same terminal sequence may be direct, nested, or in a different slot.
        models = {k: {"glyph": {"operandList": ["上", "下"], "operator": "⿱"}}
                  for k in "举奉洋位置"}
        models["洋"]["glyph"].update(operator="⿰", operandList=["氵", "羊"])
        models["位"]["glyph"].update(operandList=["下", "上"])
        fake = SimpleNamespace(
            catalog={"models": models}, data=Path("data"), read=read, parse=parse, shape=shape,
            structures={"举": [{"path": ["举[0]"]}]*6 + [{"path": ["举[1]"]}]*3},
            seq=lambda _: [("点", "上", i) for i in range(6)] + sequence,
            sources={tuple(sequence): [(k, 6) for k in models]},
            outline=SimpleNamespace(
                vectors={k: [None]*6 + expected for k in models},
                classify=lambda key, parts: (expected, None)))
        for axis in range(5):
            mismatch = expected[-1].copy()
            mismatch[axis] = "不同"
            fake.outline.vectors["置"][-1] = mismatch
            operand, = prepare("举", fake)
            self.assertEqual(operand.pool, [("奉", 6)])
        fake.outline.classify = lambda key, parts: ([None]*3, None)
        self.assertEqual(prepare("举", fake), [])

    def test_uncertain_order_does_not_supply_dimensions(self):
        group = box(0, 0, 20, 20).union(box(100, 0, 120, 20))
        same = [{"points": [[0, 0], [1, 1]]}]*2
        self.assertIsNone(independent_parts(group, group, ["点", "点"], same))

    def test_drift_and_donor_replacement_require_fallback(self):
        region = box(0, 0, 20, 20)
        vector = ["常规点", "无", "无", "无", "无"]
        op = Operand([0], region, [("甲", 1)], [vector])
        match = dict(char="甲", source=2, slots=[1])
        result = ([region], None, None, [match])
        gate = {"checks": [{"subclass": " · ".join(vector)}]}
        self.assertTrue(confirmed([op], result, gate))
        gate["checks"][0]["class_drift"] = [1]
        self.assertFalse(confirmed([op], result, gate))
        del gate["checks"][0]["class_drift"]
        match["char"] = "乙"
        self.assertFalse(confirmed([op], result, gate))
        match["char"] = "甲"
        gate["checks"][0]["subclass"] = "常规点 · 无 · 无 · 无 · 有"
        self.assertFalse(confirmed([op], result, gate))


class AttachedTerminal(unittest.TestCase):
    def test_native_rails_and_one_contact(self):
        from bench.attached_bars import attached
        from shapely.ops import unary_union
        ink = shape(parse(read(Path("data/font-inputs/73a9.json"))["path"]))
        (region, bars, end), = attached(ink, list("横横竖横"))
        self.assertEqual(end, 1)
        self.assertTrue(unary_union(bars).equals(region))
        self.assertGreater(bars[1].intersection(bars[2]).area, 1000)
        self.assertEqual(bars[2].intersection(bars[3]).area, 0)
        self.assertEqual(len(bars[2].exterior.coords), 5)
        self.assertEqual(list(attached(ink, list("横横竖撇"))), [])
        # A second connection leaves no independent terminal cut.
        joined = ink.union(box(380, 190, 550, 210))
        self.assertEqual(list(attached(joined, list("横横竖横"))), [])

    def test_visible_serif_and_other_ends_must_agree(self):
        from bench.strict_ids import compatible
        visible = ["齐横", "无", "有", "无", "无"]
        hidden = ["齐横", "无", "无", "无", "有"]
        self.assertTrue(compatible([hidden], [visible], 0))
        self.assertFalse(compatible([visible], [hidden], 0))
        self.assertFalse(compatible([hidden], [visible], None))
        self.assertFalse(compatible([hidden, hidden], [visible, visible], 0))
        for axis in (0, 1, 3):
            mismatch = visible.copy()
            mismatch[axis] = "不同"
            self.assertFalse(compatible([hidden], [mismatch], 0))

    def test_terminal_overlap_independent_of_guide(self):
        from engine.segment_checks import check, clipped_terminal
        from shapely.geometry import Polygon
        stem = Polygon([(0,0),(55,11),(60,11),(60,300),(0,300)])
        bar = Polygon([(-50,-10),(110,22),(110,-40),(-50,-40)])
        _, errors = check(["竖","横"], [None,None], [stem,bar], [[],[]], [True,True])
        self.assertEqual(errors, {0: "非贯穿接触端重叠"})
        clean = clipped_terminal(stem, bar, "竖")
        self.assertTrue(clean.union(bar).equals(stem.union(bar)))
        self.assertEqual(clean.intersection(bar).area, 0)
        self.assertIsNone(clipped_terminal(clean, bar, "竖"))
        self.assertIsNone(clipped_terminal(stem, box(-20,120,100,145), "竖"))

    def test_tiny_overlap_at_two_horizontal_tips(self):
        from engine.segment_checks import clipped_terminal
        from shapely.geometry import Polygon
        a = Polygon([(0,0),(205,0),(205,10),(195,20),(0,25)])
        b = Polygon([(195,20),(204.5,10.5),(204.5,10),(400,10),(400,40),(195,40)])
        self.assertIsNone(clipped_terminal(a,b,"横","横"))
        fixed = clipped_terminal(b,a,"横","横")
        self.assertTrue(fixed.union(a).equals(b.union(a)))
        self.assertEqual(fixed.intersection(a).area, 0)
