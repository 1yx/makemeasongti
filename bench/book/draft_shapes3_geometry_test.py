"""Endpoint repair invariants on synthetic strokes, independent of alerts."""
import unittest
from shapely.geometry import Polygon, box, LineString
from shapely.ops import unary_union
from draft_shapes3_geometry import generate, outline, shape, parse


def candidates(paths,axes,second=False):
    src={"strokes":[outline(p)for p in paths],"medians":axes}
    for event,g in generate(src,secondary=second):
        out=[shape(parse(p)) for p in g["strokes"]]
        assert unary_union(paths).symmetric_difference(unary_union(out)).area<.01
        assert all(LineString(line).difference(p).length<.01 for line,p in zip(g["medians"],out))
        yield event,out,g["medians"]


class Endpoints(unittest.TestCase):
    def test_disjoint_strokes(self):
        p=[box(0,0,50,110),box(60,90,200,130)]
        lines=[[[25,105],[25,5]],[[64,110],[195,110]]]
        self.assertFalse(list(candidates(p,lines)))
        self.assertFalse(list(candidates(p,lines,True)))

    def test_crossing_well_away_from_both_ends(self):
        p=[box(250,0,300,600),box(0,240,550,260)]
        lines=[[[275,590],[275,10]],[[4,250],[540,250]]]
        self.assertFalse(list(candidates(p,lines)))

    def test_side_tab_to_horizontal_stroke(self):
        a=Polygon([(60,0),(60,220),(110,220),(110,155),(127,155),(110,125),(110,0)])
        b=Polygon([(112,125),(320,125),(320,155),(121,155)])
        lines=[[[85,215],[85,180],[94,140],[85,95],[85,5]],[[132,140],[308,140]]]
        found=[r for r in candidates([a,b],lines) if r[0].mode=="strip" and r[0].owner==0]
        self.assertTrue(found)
        event,(new,side),mm=found[0]
        self.assertAlmostEqual(new.area,50*220)
        self.assertGreater(side.area,b.area)
        self.assertEqual(mm[1],lines[1])

    def test_duplicated_point_is_trimmed(self):
        a=Polygon([(60,0),(60,190),(100,204),(100,0)])
        b=box(0,185,300,215)
        lines=[[[80,195],[80,8]],[[10,200],[290,200]]]
        (_, (new,side),mm),=[row for row in candidates([a,b],lines) if row[0].mode=="retreat"]
        self.assertTrue(side.equals(b))
        self.assertEqual(new.bounds[3],185)
        self.assertLess(mm[0][0][1],185)

    def test_recess_and_incomplete_coverage(self):
        a=Polygon([(0,120),(200,120),(230,134),(260,120),(400,120),(400,150),(0,150)])
        b=box(200,0,260,300)
        lines=[[[4,136],[396,136]],[[230,296],[230,3]]]
        (r,)= [t for t in candidates([a,b],lines) if t[0].mode=="restore"]
        self.assertAlmostEqual(r[1][0].area,30*400)
        self.assertFalse([t for t in candidates([a,box(205,0,260,300)],lines)if t[0].mode=="restore"])


if __name__=="__main__":
    unittest.main()
