"""Synthetic regressions for local geometry, independent of any book or QA."""
import unittest
from shapely.geometry import Polygon, box, LineString
from shapely.ops import unary_union
from draft_shapes_geometry import generate, parse, shape, outline


def proposals(paths, medians, names):
    glyph=dict(strokes=[outline(p) for p in paths],medians=medians)
    for patch,new in generate(glyph, names):
        edited=[shape(parse(p)) for p in new["strokes"]]
        assert unary_union(paths).symmetric_difference(unary_union(edited)).area < .01
        assert all(LineString(m).difference(p).length < .01 for m,p in zip(new["medians"],edited))
        yield patch,edited


class LocalEdges(unittest.TestCase):
    def test_regular_crossing(self):
        a=box(60,0,110,450)
        b=box(0,200,180,230)
        self.assertFalse(list(proposals([a,b],[[[85,445],[85,5]],[[1,215],[179,215]]],["竖","横"])))

    def test_notch_with_cover(self):
        a=Polygon([(60,0),(60,200),(78,215),(60,230),(60,450),(110,450),(110,0)])
        b=box(0,200,180,230)
        lines=[[[85,445],[85,5]],[[1,215],[179,215]]]
        (patch,(z,w)),=proposals([a,b],lines,["竖","横"])
        self.assertEqual(z.area,50*450)
        self.assertTrue(w.equals(b))
        self.assertEqual(patch.rule,"交横处竖缘内缺")

    def test_notch_without_ink(self):
        a=Polygon([(60,0),(60,200),(78,215),(60,230),(60,450),(110,450),(110,0)])
        b=box(0,200,60,230)
        lines=[[[85,445],[85,5]],[[1,215],[59,215]]]
        self.assertFalse(list(proposals([a,b],lines,["竖","横"])))

    def test_three_way_shoulder(self):
        a=Polygon([(80,0),(80,100),(66,200),(99,215),(80,230),(80,450),(130,450),(130,0)])
        b=box(10,200,160,230)
        c=Polygon([(66,200),(80,100),(12,20),(0,30),(45,120)])
        lines=[[[105,440],[105,5]],[[11,215],[153,215]],[[66,195],[62,125],[9,30]]]
        (patch,(z,w,q)),=proposals([a,b,c],lines,["竖","横","撇"])
        self.assertEqual(patch.rule,"横竖撇三笔交口")
        self.assertTrue(w.equals(b))
        self.assertGreater(q.area,c.area)
        self.assertAlmostEqual(z.area,50*450)

    def test_horizontal_shoulder(self):
        a=Polygon([(0,120),(153,120),(200,100),(200,143),(0,143)])
        b=Polygon([(153,120),(200,100),(34,0),(25,13)])
        lines=[[[2,132],[198,132]],[[172,105],[32,10]]]
        (patch,(z,w)),=proposals([a,b],lines,["横","撇"])
        self.assertEqual(patch.rule,"横尾误入撇肩")
        self.assertAlmostEqual(z.area,23*200)
        self.assertGreater(w.area,b.area)

    def test_unrelated_shoulder(self):
        a=Polygon([(0,120),(153,120),(200,100),(200,143),(0,143)])
        b=Polygon([(153,117),(200,97),(34,0),(25,10)])
        lines=[[[2,132],[198,132]],[[172,103],[32,10]]]
        self.assertFalse(list(proposals([a,b],lines,["横","撇"])))

    def test_two_consecutive_dots(self):
        a=Polygon([(0,100),(15,100),(44,68),(40,48),(55,0),(36,0),(19,32),(15,48)])
        b=Polygon([(40,48),(64,36),(69,15),(69,0),(55,0)])
        lines=[[[10,98],[27,50],[45,2]],[[43,46],[60,3]]]
        (patch,(z,w)),=proposals([a,b],lines,["点","点"])
        self.assertEqual(patch.rule,"相接双点")
        self.assertEqual(z.bounds[1],w.bounds[3])
        self.assertGreater(w.area,b.area)


if __name__ == "__main__":
    unittest.main()
