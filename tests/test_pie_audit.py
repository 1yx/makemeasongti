import json
import unittest
from pathlib import Path

from shapely.geometry import Polygon, box

from engine.outlines import parse, shape
from engine.pie_audit import inspect_turn


class PieAudit(unittest.TestCase):
    def test_round7_final_paths(self):
        cases = json.loads(Path(__file__).with_name("round7_pie.json").read_text())
        self.assertEqual(sum(row["rejected"] for row in cases.values()), 12)
        for key, row in cases.items():
            with self.subTest(stroke=key):
                font = Path("data/font-inputs") / f"{ord(key[0]):x}.json"
                ink = row.get("ink") or json.loads(font.read_text())["path"]
                proof = inspect_turn(shape(parse(row["stroke"])), shape(parse(ink)),
                                     [shape(parse(q)) for q in row["neighbors"]], row["reason"])
                self.assertEqual(proof is None, row["rejected"])
                if row.get("from_right"):
                    self.assertTrue(proof["native_serif"])
                    self.assertTrue(proof["from_right"])
                    self.assertGreaterEqual(len(proof["widths"]), 11)
                    self.assertIsNone(inspect_turn(shape(parse(row["stroke"])), shape(parse(ink)),
                                                   [], row["reason"]))
                json.dumps(proof)

    def test_shared_edge_requires_both_neighbor_and_ink(self):
        p = Polygon([(100, 500), (140, 500), (140, 400), (20, 0), (0, 10)])
        neighbor = box(140, 0, 180, 500)
        ink = p.union(neighbor)
        reason = "右缘转角异常"
        self.assertIsNone(inspect_turn(p, p, [neighbor], reason))
        self.assertIsNone(inspect_turn(p, ink, [], reason))
        self.assertIsNone(inspect_turn(p, ink, [neighbor], "左缘转角异常"))
        self.assertIsNone(inspect_turn(p, ink, [neighbor], "笔身宽度异常"))
        proof = inspect_turn(p, ink, [neighbor], reason)
        self.assertEqual(proof["contacts"][1], [100, 0])
