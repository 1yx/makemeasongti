"""Synthetic regressions. These tests do not load book drawings or QA verdicts."""
import unittest
from shapely.geometry import Polygon,LineString,box
from shapely.affinity import translate
from shapely.ops import unary_union
from draft_shapes7_geometry import bends,sidefill,straight_through,shoulder,straight_median
from draft_shapes7_meeting import upper_join
from draft_shapes7_flank import bridge,cusps
from draft_shapes6_measure import duplicates
from draft_shapes5_geometry import oblique_foot


class TestRawWitness(unittest.TestCase):
    def test_exact_duplicate_requires_header_and_entire_curve(self):
        a=[1,7,23,[[0,0],[10,10],[40,15]]]
        b=[1,7,23,[[0,0],[10,11],[40,15]]]
        c=[1,8,23,[[0,0],[10,10],[40,15]]]
        self.assertEqual(duplicates([a,b,c,a,b,a]),[[1,4,6],[2,5]])
        self.assertEqual(duplicates([a,b,c]),[])


class TestIntersections(unittest.TestCase):
    def same_ink(self,before,after):
        self.assertLess(unary_union(before).symmetric_difference(unary_union(after)).area,.005)

    def setUp(self):
        self.crossing=Polygon([(0,0),(90,30),(120,53),(150,50),(240,80),(240,110),(0,30)])
        self.bar=box(85,-15,155,130)
        self.vertical=Polygon([(100,10),(160,10),(160,250),(100,250),(100,150),
                               (111,121),(100,65)])
        self.m=LineString([(130,247),(130,15)])
        self.peer=box(55,65,113,150)

    def test_restore_only_a_buried_slant(self):
        for algorithm in (bends,bridge):
            for x,y in ((0,0),(100,462)):
                a,b=[translate(v,x,y)for v in (self.crossing,self.bar)]
                result=list(algorithm(a,b))
                self.assertTrue(result)
                for region,repaired in result:
                    self.same_ink([a,b],[repaired,b])
                    self.assertLess(region.difference(b).area,.005)
                self.assertFalse(list(algorithm(a,translate(b,180,0))))

    def test_bare_outer_serif_does_not_move(self):
        top=Polygon([(0,0),(240,0),(240,31),(218,51),(203,30),(0,30)])
        self.assertFalse(list(bridge(top,self.bar)))
        self.assertFalse(list(bends(top,self.bar)))

    def test_upright_keeps_lower_and_upper_exposed_sides(self):
        b=self.peer
        stems=list(straight_through(0,self.vertical,[self.m,None],[self.vertical,b],["竖","撇"]))
        self.assertEqual(len(stems),1)
        *_,updates=stems[0]
        self.same_ink([self.vertical,b],list(updates.values()))
        self.assertLess(updates[0].symmetric_difference(box(100,10,160,250)).area,.001)
        self.assertTrue(updates[0].covers(self.m))
        self.assertAlmostEqual(updates[1].bounds[2],100)
        self.assertTrue(list(sidefill(self.vertical,b,self.m)))

    def test_reject_incomplete_coverage_and_oblique_axis(self):
        peer=box(55,65,113,114)
        self.assertFalse(list(straight_through(0,self.vertical,[self.m,None],[self.vertical,peer],["竖","撇"])))
        self.assertFalse(list(sidefill(self.vertical,peer,self.m)))
        bent=LineString([(130,230),(120,15)])
        self.assertFalse(list(straight_through(0,self.vertical,[bent,None],[self.vertical,self.peer],["竖","撇"])))

    def test_continue_upper_shoulder_inside_existing_ink(self):
        a=Polygon([(100,10),(160,10),(160,177),(151,174),(140,204),(100,210)])
        b=box(90,165,220,220)
        m=LineString([(130,205),(130,30)])
        rows=list(shoulder(a,b,m))
        self.assertEqual(len(rows),1)
        self.same_ink([a,b],[rows[0][1],b])
        self.assertFalse(list(shoulder(a,translate(b,100,0),m)))

    def test_concave_tip_requires_neighbor_ink(self):
        a=Polygon([(110,100),(180,100),(168,140),(195,100),(230,100),(230,300),(110,300)])
        b=box(156,83,202,142)
        m=LineString([(167,171),(130,265)])
        rows=list(cusps(a,b,m,None))
        self.assertEqual(len(rows),2)
        for chip,u,v in rows:
            self.assertTrue(u.covers(m))
            self.same_ink([a,b],[u,v])
        self.assertFalse(list(cusps(a,translate(b,-40,0),m,None)))

    def test_upper_join_starts_on_exposed_vertical(self):
        stem=box(100,10,152,240)
        cross=Polygon([(152,191),(220,222),(450,222),(450,191)])
        under=box(140,190,229,226)
        m=LineString([(188,206),(425,206)])
        shaft=LineString([(126,231),(126,19)])
        rows=list(upper_join(stem,cross,m,under,shaft))
        self.assertTrue(rows)
        for _,bar,_ in rows:
            self.assertAlmostEqual(bar.bounds[0],152)
            self.same_ink([stem,cross,under],[stem,bar,under])
        self.assertFalse(list(upper_join(stem,cross,m,translate(under,120,0),shaft)))

    def test_axis_chord_must_stay_in_restored_body(self):
        points=[[5,25],[84,25],[113,37],[145,25],[225,25]]
        slant=LineString(points)
        self.assertEqual(straight_median(points,slant.buffer(1),[113,37]),points)
        fine=straight_median(points,box(0,0,235,45),[113,37])
        self.assertNotEqual(fine,points)
        self.assertEqual((fine[0],fine[-1]),(points[0],points[-1]))

    def test_oblique_foot_does_not_cut_an_existing_axis(self):
        body=box(80,0,140,220)
        tip=box(132,208,156,238)
        self.assertTrue(list(oblique_foot(body,tip,LineString([(110,220),(110,0)]))))
        self.assertFalse(list(oblique_foot(body,tip,LineString([(135,220),(135,0)]))))


if __name__=="__main__":
    unittest.main()
