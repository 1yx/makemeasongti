"""Regression tests on synthetic contacts and optional frozen review sources."""
import unittest

from draft_ownership import OUT, BOOK, ROOT, read, digest
from draft_ownership_geometry import generate, parse, shape, LineString


def glyph(a,b,la,lb):
    return dict(char="案",strokes=[a,b],medians=[la,lb])


def cap_pair():
    return glyph("M10 450 L400 450 L400 150 L360 150 L360 420 L160 420 L190 375 L164 377 L136 420 L10 420 Z",
                 "M136 420 L164 377 L45 240 L30 252 Z",
                 [[14,435],[380,435],[380,156]],[[139,415],[121,362],[39,250]])


def wedge_pair():
    return glyph("M20 470 L420 470 L420 310 L458 289 L420 280 L420 250 L380 250 L380 420 L20 420 Z",
                 "M420 316 L464 310 L464 100 L420 100 Z",
                 [[25,445],[400,445],[400,310],[416,288]],[[442,308],[442,102]])


class TestInk(unittest.TestCase):
    def test_cap_on_underside(self):
        original=cap_pair()
        event,edited=generate(original,["横折钩","撇"])[0]
        self.assertEqual(event.name,"横下附笔")
        self.assertEqual(generate(edited,["横折钩","撇"]),[])
        self.assertEqual(edited["medians"],original["medians"])

    def test_repeated_foot(self):
        original=wedge_pair()
        event,edited=generate(original,["横折","竖"])[0]
        self.assertEqual(event.name,"竖脚重复")
        self.assertEqual(edited["strokes"][1],original["strokes"][1])
        self.assertNotEqual(edited["medians"][0],original["medians"][0])
        self.assertEqual(generate(edited,["横折","竖"]),[])

    def test_no_neighbor(self):
        before=cap_pair()
        before["strokes"][1]="M500 200 L500 300 L510 300 L510 200 Z"
        self.assertEqual(generate(before,["横折钩","撇"]),[])

    def test_irrelevant_strokes(self):
        left=cap_pair()
        x,g=generate(left,["横折钩","撇"])[0]
        outlier="M800 200 L800 300 L810 300 L810 200 Z"
        incoming=dict(char="对",strokes=[outlier,left["strokes"][1],outlier,left["strokes"][0]],
                      medians=[[[805,298],[805,204]],left["medians"][1],[[805,298],[805,204]],left["medians"][0]])
        y,h=generate(incoming,["竖","撇","竖","横折钩"])[0]
        self.assertEqual(x.name,y.name)
        self.assertEqual([h["strokes"][3],h["strokes"][1]],g["strokes"])

    def test_known_sources(self):
        if not (OUT/"plates/index.json").is_file():
            self.skipTest("optional source snapshots absent")
        records=read(OUT/"plates/index.json")
        catalog=read(BOOK/"data/catalog.json")["characters"]
        for key,ids in {"纗":(19,20),"蠥":(8,20),"轥":(19,12),"霫":(15,14)}.items():
            ref=records[key]
            file=ROOT/ref["file"]
            if "repairs" in file.parts or not file.is_file() or digest(file.read_bytes())!=ref["source_glyph_sha256"]:
                self.skipTest("bound source absent")
            stored=read(file)
            names=[v[0] for v in catalog[key]["sequence"]]
            for g in (stored,dict(stored,char="替")):
                result=generate(g,names)
                self.assertEqual(len(result),1)
                action,change=result[0]
                self.assertEqual((action.giver+1,action.taker+1),ids)
                i,j=action.giver,action.taker
                a,b=[shape(parse(g["strokes"][p])) for p in (i,j)]
                c,d=[shape(parse(change["strokes"][p])) for p in (i,j)]
                self.assertLess(a.union(b).symmetric_difference(c.union(d)).area,.015)
                for t,p in ((i,c),(j,d)):
                    line=LineString(change["medians"][t])
                    self.assertTrue(line.is_simple)
                    self.assertLess(line.difference(p).length,.01)


if __name__=="__main__":
    unittest.main()
