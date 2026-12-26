"""Synthetic regressions. No character names, recorded contours or QA input."""
import unittest
from shapely.geometry import Polygon, box, LineString
from shapely.ops import unary_union
import draft_shapes2_geometry as standard
import draft_shapes2_detail as axial
import draft_shapes2_caps as caps
import draft_shapes2_seams as tilted
from draft_shapes2_geometry import outline, shape, parse


def proposals(module,paths, medians, names):
    glyph=dict(strokes=[outline(p) for p in paths],medians=medians)
    for events,new in module.generate(glyph, names):
        edited=[shape(parse(p)) for p in new["strokes"]]
        assert unary_union(paths).symmetric_difference(unary_union(edited)).area < .01
        assert all(LineString(m).difference(p).length < .01 for m,p in zip(new["medians"],edited))
        assert all(LineString(m).is_simple for m in new["medians"])
        assert all(p.geom_type=="Polygon" and not p.interiors for p in edited)
        yield events,edited,new["medians"]


class Contacts(unittest.TestCase):
    def test_no_contact_no_edit(self):
        p=[box(0,120,400,150),box(200,0,260,110)]
        m=[[[4,135],[396,135]],[[230,100],[230,3]]]
        for source in (standard,axial,caps,tilted):
            self.assertFalse(list(proposals(source,p,m,["横","竖"])))

    def test_intentional_overlap(self):
        p=[box(0,120,400,150),box(200,0,260,300)]
        m=[[[4,135],[396,135]],[[230,296],[230,3]]]
        for source in (standard,axial,caps,tilted):
            self.assertFalse(list(proposals(source,p,m,["横","竖"])))

    def test_notch(self):
        a=Polygon([(0,120),(200,120),(230,134),(260,120),(400,120),(400,150),(0,150)])
        b=box(200,0,260,300)
        m=[[[4,136],[396,136]],[[230,296],[230,3]]]
        (events,(x,y),mm),=proposals(standard,[a,b],m,["横","竖"])
        self.assertAlmostEqual(x.area,30*400)
        self.assertTrue(y.equals(b))
        self.assertEqual(events[0].evidence["action"],"restore")
        self.assertEqual(mm,m)

    def test_notch_with_uncovered_tip(self):
        a=Polygon([(0,120),(200,120),(230,134),(260,120),(400,120),(400,150),(0,150)])
        b=box(205,0,260,300)
        m=[[[4,136],[396,136]],[[230,296],[230,3]]]
        self.assertFalse(list(proposals(standard,[a,b],m,["横","竖"])))

    def test_shoulder_beside_a_vertical(self):
        a=Polygon([(80,0),(80,100),(66,200),(80,200),(80,450),(130,450),(130,0)])
        b=Polygon([(66,200),(80,100),(12,20),(0,30),(45,120)])
        lines=[[[105,440],[105,5]],[[66,195],[62,125],[9,30]]]
        (events,(x,y),mm),=proposals(axial,[a,b],lines,["竖","撇"])
        self.assertEqual(x.area,50*450)
        self.assertGreater(y.area,b.area)
        self.assertEqual(events[0].kind,"直笔附肩")

    def test_dot_does_not_carry_fold(self):
        a=Polygon([(130,280),(171,274),(202,235),(192,210),(184,172),
                   (145,174),(162,219),(126,267)])
        b=Polygon([(0,165),(170,165),(170,90),(214,90),(214,165),
                   (230,180),(190,210),(158,185),(0,185)])
        lines=[[[145,270],[178,222],[174,175]],[[5,175],[192,175],[192,95]]]
        (events,(x,y),mm),=proposals(caps,[a,b],lines,["点","横折"])
        self.assertEqual(events[0].kind,"点尾误带折角")
        self.assertLess(x.area,a.area)
        self.assertGreater(mm[0][-1][1],lines[0][-1][1])
        self.assertEqual(mm[1],lines[1])
        self.assertFalse(list(proposals(caps,[a,b],lines,["提","竖"])))

    def test_fold_meets_lower_roof(self):
        a=Polygon([(0,300),(100,300),(100,165),(143,167),(220,206),
                   (192,230),(170,205),(150,205),(150,325),(0,325)])
        b=Polygon([(0,180),(144,180),(144,50),(182,50),(182,180),
                   (150,205),(0,205)])
        lines=[[[5,312],[124,312],[124,192],[184,199]],[[5,190],[164,190],[164,55]]]
        (events,(x,y),mm),=proposals(caps,[a,b],lines,["横折","横折钩"])
        self.assertEqual(events[0].kind,"折底误带下折肩")
        self.assertLessEqual(x.bounds[2],150)
        self.assertEqual(y.bounds[2],220)
        self.assertLessEqual(mm[0][-1][0],150)


if __name__=="__main__":
    unittest.main()
