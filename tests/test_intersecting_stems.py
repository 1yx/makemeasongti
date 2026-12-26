"""Crossing regressions independent of stroke numbers, character and winding."""
import unittest
import json
from pathlib import Path
from shapely.geometry import LineString
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from engine.intersecting_stems import restore
from engine.outlines import parse, shape
from bench.book.independent import edge_break, mask

FIXTURES=Path(__file__).parent/"fixtures"/"crossing_stems"


def example(name):
    return json.loads((FIXTURES/(name+".json")).read_bytes())


class IntersectingStems(unittest.TestCase):
    def setUp(self):
        self.sweep = Polygon([(-240,-170), (0,60), (0,90), (27,87), (340,390),
                              (390,360), (90,80), (0,0), (-224,-183)])
        self.stem = Polygon([(0,-410), (0,0), (90,80), (100,79), (80,55),
                             (80,-320), (320,-320), (320,-410)])
        self.distant = box(-300,-500,-280,-200)

    def test_transfers_corner_with_original_ink_and_complete_overlap(self):
        pieces=[self.sweep,self.stem]
        corrected,log=restore(pieces)
        self.assertEqual([c['strokes'] for c in log], [[1,2]])
        a,b=corrected
        self.assertTrue(unary_union(pieces).equals(unary_union(corrected)))
        self.assertLess(a.area,self.sweep.area)
        self.assertEqual(b.bounds[3],90)
        self.assertGreater(a.intersection(b).area,0)
        self.assertEqual(restore(corrected)[1],[])

    def test_order_and_unrelated_strokes_do_not_identify_target(self):
        a,b=restore([self.sweep,self.stem])[0]
        after,log=restore([self.stem.reverse(),self.distant,self.sweep.reverse()])
        self.assertEqual(log[0]['strokes'],[3,1])
        self.assertTrue(after[0].equals(b) and after[2].equals(a))
        self.assertTrue(after[1].equals(self.distant))

    def test_ordinary_shoulder_or_no_shared_cut_is_untouched(self):
        ordinary=Polygon([(-240,-170),(0,60),(27,87),(340,390),
                          (390,360),(90,80),(0,0),(-224,-183)])
        self.assertEqual(restore([ordinary,self.stem])[1],[])
        self.assertEqual(restore([self.sweep,self.distant])[1],[])
        self.assertEqual(restore([self.sweep,box(0,-360,90,45)])[1],[])

    def test_original_and_user_approved_versions(self):
        before=example("before")
        approved=example("approved")
        initial=[shape(parse(s)) for s in before["strokes"]]
        expected=[shape(parse(s)) for s in approved["strokes"]]
        for identity in (before["char"],"甲"):
            glyph=dict(before,char=identity)
            recovered,changes=restore([shape(parse(s)) for s in glyph["strokes"]])
            self.assertEqual([x["strokes"] for x in changes],[[10,12]])
            self.assertTrue(all(a.symmetric_difference(b).area<.01
                                for a,b in zip(recovered,expected,strict=True)))
        self.assertEqual(restore(expected)[1],[])
        self.assertLess(unary_union(initial).symmetric_difference(unary_union(expected)).area,.001)
        self.assertLess(abs(mask(before["strokes"])-mask(approved["strokes"])).max(),160)
        for p,m in zip(expected,approved["medians"],strict=True):
            self.assertTrue(p.covers(LineString(m)))

    def test_independent_alert_identifies_stroke_not_only_character(self):
        def hits(row):
            return [i for i in (10,11) if edge_break(
                shape(parse(row["strokes"][i-1])),LineString(row["medians"][i-1]))]
        self.assertEqual(hits(example("before")),[10])
        self.assertEqual(hits(example("approved")),[])


if __name__ == '__main__':
    unittest.main()
