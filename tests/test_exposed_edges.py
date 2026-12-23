import json
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon, box

from bench.stroke_summary import visible
from engine import exposed_edges
from engine.contour_model import register
from engine.outline_gate import OutlineGate
from engine.outlines import parse, shape


class VisibleEnds(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path("data/candidates/stroke_atlas")
        atlas = json.loads((root / "atlas.js").read_text().split("=", 1)[1][:-1])
        gate = cls.gate = OutlineGate.__new__(OutlineGate)
        gate.members, gate.models = {}, {}
        gate.labels, gate.records, gate.edges = [], [], []
        cls.items = {}
        for kind, chars, slots in [
            ("弧", "他们休位亿", [2] * 5),
            ("直", "石岩硬码矾", [3, 6, 3, 3, 3]),
            ("无", "千爪禾秃秀", [3] * 5),
        ]:
            vec = ("垂竖", kind, "有", "有", "无")
            ids = gate.members["竖", vec] = []
            for k, i in zip(chars, slots, strict=True):
                g = atlas["glyphs"][k]
                if str(i - 1) in g.get("referenceLines", {}):
                    strokes = [atlas["paths"][j] for j in g["paths"]]
                    guide = g["referenceLines"][str(i - 1)]
                else:
                    # Stored candidate for geometry tests only, outside the donor pool.
                    archived = json.loads(Path(
                        f"data/candidates/gsc1_production/glyphs/{k}.json"
                    ).read_text())
                    strokes, guide = archived["strokes"], archived["medians"][i - 1]
                paths = [shape(parse(s)) for s in strokes]
                poly = paths.pop(i - 1)
                body, cuts = visible(poly, guide, (True, False), vec[0])
                values, _ = exposed_edges.measure(poly, body, cuts, vec, paths)
                cls.items[k] = (vec, poly, guide, paths)
                ids.append(len(gate.records))
                gate.labels.append([k, "竖", vec, i])
                gate.records.append(register(body, vec[0], vec, "竖", cuts))
                gate.edges.append(values)

    def test_exposed_serif_cannot_borrow_another_model(self):
        for k in "他们休位亿石岩硬码矾":
            vec, p, line, others = self.items[k]
            result = self.gate.compare_candidates(k, "竖", vec, p, line, others)
            self.assertEqual(result["samples"], 4)
            self.assertFalse(result["reason"], k)
            self.assertNotIn("unobservable", result)
            self.assertEqual("头部回收弧深" in result["ends"], vec[1] == "弧")
            for kind in {"弧", "直", "无"} - {vec[1]}:
                wrong = [vec[0], kind, *vec[2:]]
                self.assertEqual(
                    self.gate.compare(k, "竖", wrong, p, line, others)["reason"],
                    "头部衬线形态不符", k,
                )

    def test_flattening_exposed_return_is_detected(self):
        vec, p, line, others = self.items["他"]
        pts = np.array(p.exterior.coords)
        # Preserve the tip, junction and shaft; replace just the curve by a line.
        bad = Polygon(pts[~((pts[:, 0] > 239.62) & (pts[:, 0] < 269.31))])
        r = self.gate.compare_candidates("他", "竖", vec, bad, line, others)
        self.assertEqual(r["reason"], "头部衬线形态不符")

    def test_hidden_seam_does_not_contribute_to_terminal_extent(self):
        shaft = box(0, 0, 50, 500)
        spike = box(45, 10, 110, 24)
        p = shaft.union(spike)
        vec = ("垂竖", "无", "无", "无", "有")
        body, cuts = visible(p, [(25,500),(25,0)], (False,True), vec[0])
        def measure(others):
            return exposed_edges.measure(p, body, cuts, vec, others)[0]
        self.assertEqual(measure([])["尾部两侧外伸"], 60)
        self.assertEqual(measure([spike])["尾部两侧外伸"], 0)
