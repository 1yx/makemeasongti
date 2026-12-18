import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon, box

from bench.stroke_summary import references, visible
from engine.admission import production_seeds, read, vetoes
from engine.contour_model import diagram, fit, register, score
from engine.outline_gate import OutlineGate
from engine.outlines import parse, shape
from engine.visible_arcs import comparable, runs, vertices


class VisibleArcTests(unittest.TestCase):
    def test_one_cut_does_not_vote_even_with_extra_vertices(self):
        cut = [(0, 100), (60, 100)]
        corners = [(60, 0), (60, 100), (32, 100), (0, 100), (0, 0)]
        for pts in (corners, corners[::-1], corners[2:]+corners[:2]):
            poly = Polygon(pts)
            p, _, arcs = register(poly, "垂竖", cuts=[cut])
            self.assertEqual(len(arcs), 1)
            self.assertEqual(len(vertices(p, arcs[0])), 4)
        with self.assertRaises(ValueError):
            runs(poly, [[(0, 100), (60, 0)]])

    def test_both_cuts_leave_separate_edges_and_real_spikes(self):
        cuts = [[(0, 360), (60, 360)], [(0, 0), (60, 0)]]
        def record(poly):
            return register(poly, "垂竖", cuts=cuts)
        plain = box(0, 0, 60, 360)
        model = fit([record(plain)]*3, "垂竖")
        self.assertEqual(diagram(model)["arcs"], 2)
        self.assertFalse(score(model, record(plain), "垂竖")["reason"])
        bad = plain.union(Polygon([(60, 180), (90, 182), (60, 184)]))
        self.assertEqual(score(model,record(bad),"垂竖")["reason"], "局部差异")

    def test_only_endpoint_runs_can_lose_correspondence(self):
        ids = np.arange(384)
        ids[:12] = ids[50:52] = 0
        ids[-18:] = 383
        keep = comparable(ids)
        self.assertTrue(keep[11:-17].all())
        self.assertFalse(keep[0] or keep[-1])

    def test_suan_6_same_covered_group_and_threshold(self):
        vec = ("常规点","无","无","有","无")
        pool = production_seeds(Path("data"),vetoes())
        refs = references()["点",vec]
        gate = OutlineGate.__new__(OutlineGate)
        gate.models, gate.records = {}, []
        gate.labels = [(k,"点",vec,i) for k,i in refs]
        gate.members = {("点",vec):list(range(len(refs)))}
        for k,i in refs:
            g = read(pool[k][0])
            p = shape(parse(g["strokes"][i-1]))
            body,cuts = visible(p,g["medians"][i-1],(True,False),vec[0])
            gate.records.append(register(body,vec[0],vec,"点",cuts))
        glyph = read(Path("data/candidates/gsc1_quad3500/glyphs/算.json"))
        parts = [shape(parse(s)) for s in glyph["strokes"]]
        r = gate.compare("算","点",vec,parts[5],glyph["medians"][5],parts[:5]+parts[6:])
        self.assertFalse(r["reason"])
        self.assertEqual(r["limits"],[.12,.4])
        self.assertIn("头部两侧外伸",r["ends"])
        self.assertLess(r["local"],.4)
