import unittest
from pathlib import Path

from shapely.geometry import Polygon, box
from bench.stroke_summary import references
from engine.admission import production_seeds, read, vetoes
from engine.contour_model import register, fit, score
from engine.outlines import parse, shape


class DotShape(unittest.TestCase):
    def test_broad_dots_and_counterexamples(self):
        vec = ("常规点", "无", "无", "无", "无")
        pool = production_seeds(Path("data"), vetoes())
        def record(p):
            return register(p, vec[0], vec, "点")
        refs = [record(shape(parse(read(pool[k][0])["strokes"][i-1])))
                for k,i in references()["点", vec]]
        model = fit(refs, vec[0])
        strokes = read(Path("data/candidates/gsc1_quad3500/glyphs/臂.json"))["strokes"]
        for i in (7,9):
            p = shape(parse(strokes[i-1]))
            self.assertFalse(score(model,record(p),vec[0])["reason"])
        for p in [box(0,0,100,100), Polygon([(0,100),(100,0),(50,0)]),
                  Polygon([(0,100),(100,0),(90,0),(0,90)])]:
            self.assertTrue(score(model,record(p),vec[0])["reason"])
