"""Synthetic geometry controls without production inputs or reference verdicts."""
import unittest
from shapely.geometry import Polygon, box, LineString
from shapely.ops import unary_union
from draft_shapes4_geometry import generate, outline, shape, parse
from draft_shapes4_extra import generate as wall
from draft_shapes4_exchange import generate as join
from draft_shapes4_restore import generate as restore
from draft_shapes4_tips import generate as tips


def candidates(paths,axes,names,method):
    raw={"strokes":[outline(p)for p in paths],"medians":axes}
    for sites,g in method(raw,names):
        out=[shape(parse(p)) for p in g["strokes"]]
        assert unary_union(paths).symmetric_difference(unary_union(out)).area<.01
        assert all(LineString(line).difference(p).length<.01 for line,p in zip(g["medians"],out))
        assert all(LineString(line).is_simple for line in g["medians"])
        assert len(out)==len(paths)
        yield sites,out,g["medians"]


class InteriorTransfers(unittest.TestCase):
    def test_separated_pens_never_gain_material(self):
        paths=[box(0,0,50,110),box(60,90,200,130)]
        axes=[[[25,105],[25,5]],[[64,110],[195,110]]]
        for method in (generate,wall,join,restore,tips):
            with self.subTest(method.__module__):
                self.assertFalse(list(candidates(paths,axes,["竖","横"],method)))

    def test_natural_round_cap_not_transferred(self):
        a=Polygon([(50,10),(50,256),(130,242),(124,231),(113,226),(96,222),(96,10)])
        b=box(0,100,240,122)
        lines=[[[73,244],[73,15]],[[6,111],[236,111]]]
        for method in (generate,wall,join,restore,tips):
            for event,out,mm in candidates([a,b],lines,["竖","横"],method):
                self.assertLess(out[0].symmetric_difference(a).intersection(box(0,210,150,265)).area,.01)

    def test_terminal_interlock_becomes_straight(self):
        a=box(100,160,150,340)
        b=box(100,0,150,160)
        thorn=Polygon([(108,160),(120,184),(129,160)])
        p=[a.difference(thorn),b.union(thorn)]
        lines=[[[125,325],[125,188]],[[125,150],[125,3]]]
        for method in (join,restore):
            with self.subTest(method.__module__):
                edits=list(candidates(p,lines,["竖","竖"],method))
                self.assertTrue(any(a.equals(new[0]) and b.equals(new[1]) for _,new,_ in edits))

    def test_ledge_only_inside_other_pen(self):
        a=Polygon([(100,0),(100,184),(106,184),(152,230),(152,0)])
        b=Polygon([(52,130),(200,278),(200,336),(52,188)])
        axes=[[[126,198],[126,3]],[[192,299],[64,170]]]
        edits=list(candidates([a,b],axes,["竖","平撇"],wall))
        cleaned=[o for e,o,m in edits if e[0]["kind"]=="斜切竖左肩"]
        self.assertEqual(len(cleaned),1)
        self.assertTrue(cleaned[0][1].equals(b))
        self.assertAlmostEqual(cleaned[0][0].intersection(b).area,0)
        self.assertTrue(a.difference(cleaned[0][0]).covered_by(b))

    def test_triangle_passes_back_to_a_vertical(self):
        stem=box(80,20,130,228)
        top=Polygon([(80,228),(130,266),(130,248),(198,186),(175,171),(130,222),(130,228)])
        axes=[[[105,222],[105,25]],[[119,241],[149,217],[179,185]]]
        edits=list(candidates([stem,top],axes,["竖","点"],wall))
        self.assertTrue(any(out[0].area>stem.area and out[1].bounds[0]>=130-.01 for _,out,_ in edits))

    def test_crossing_supports_missing_stem_from_two_neighbors(self):
        stem=box(80,0,120,260)
        chip=Polygon([(80,90),(95,150),(80,185)])
        bar=box(20,150,220,185)
        slope=Polygon([(14,12),(55,12),(80,90),(95,150),(45,150)])
        paths=[stem.difference(chip),bar,slope]
        axes=[[[100,253],[100,10]],[[26,166],[215,166]],[[65,149],[57,92],[36,20]]]
        for method in (join,restore):
            with self.subTest(method.__module__):
                edits=list(candidates(paths,axes,["竖","横","撇"],method))
                self.assertTrue(any(out[0].equals(stem) and out[1].equals(bar)
                                    and out[2].area<slope.area for _,out,_ in edits))

    def test_repair_never_bridges_white_ink(self):
        a=Polygon([(0,120),(200,120),(230,134),(260,120),(400,120),(400,150),(0,150)])
        b=box(212,0,260,300)
        lines=[[[4,136],[396,136]],[[230,296],[230,3]]]
        for method in (generate,wall,join,restore,tips):
            for _,out,_ in candidates([a,b],lines,["横","竖"],method):
                self.assertGreater(box(0,120,400,150).difference(out[0]).area,.05)

    def test_sloping_crossing_restores_both_sides(self):
        stem=box(100,0,150,280)
        bar=Polygon([(0,150),(270,177),(270,207),(0,180)])
        tooth=Polygon([(132,193.2),(150,195),(150,246)])
        notched=Polygon([(128,162.8),(150,165),(150,246)])
        a=bar.union(tooth)
        b=stem.difference(notched)
        lines=[[[5,165.5],[265,191.5]],[[125,276],[125,5]]]
        edits=list(candidates([a,b],lines,["横","竖"],join))
        self.assertTrue(any(out[0].symmetric_difference(bar).area<.01 and
                            out[1].symmetric_difference(stem).area<.01 for _,out,_ in edits))


if __name__=="__main__":
    unittest.main()
