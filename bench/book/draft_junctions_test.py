"""Regression checks for candidate discovery only. No gate is asserted."""
from __future__ import annotations

from pathlib import Path
import json
import unittest

from draft_junctions import BOOK, bands, locate, parse, shape


def outline(*pts):
    return "M"+" L".join(f"{x} {y}" for x,y in pts)+" Z"


class Ownership(unittest.TestCase):
    stem=outline((100,80),(146,80),(146,400),(100,370))
    pie=outline((100,370),(65,300),(20,255),(6,267),(45,330),
                (90,445),(100,482),(100,600),(146,600),(146,400))
    lines=[[(123,378),(123,81)],[(123,598),(123,450),(58,310),(10,260)]]
    labels=["竖","撇"]

    def test_transferred_head(self):
        found=locate([self.stem,self.pie],self.lines,self.labels)
        self.assertEqual([(v["kind"],v["strokes"]) for v in found if "落入" in v["kind"]],
                         [("竖头落入撇",[1,2])])

    def test_transferred_horizontal(self):
        base=outline((90,402),(310,402),(310,430),(90,430))
        pie=outline((310,402),(385,402),(266,272),(280,258),(423,379),
                    (445,430),(310,430))
        events=locate([base,pie],[[(92,416),(307,416)],[(431,423),(387,386),(275,265)]],["横","撇"])
        self.assertTrue(any(e["kind"]=="横端落入撇" and e["side"]=="右" for e in events))

    def test_simple_contact_with_own_head(self):
        stem=outline((100,80),(146,80),(146,600),(100,600))
        pie=outline((100,370),(65,300),(20,255),(6,267),(45,330),(90,445),(130,445))
        self.assertEqual(locate([stem,pie],[[(123,598),(123,81)],self.lines[1]],self.labels),[])

    def test_irrelevant_strokes_and_position(self):
        other=outline((500,5),(500,200),(540,200),(540,5))
        events=locate([other,self.pie,other,self.stem],
            [[(520,200),(520,6)],self.lines[1],[(520,200),(520,6)],self.lines[0]],
            ["竖","撇","竖","竖"])
        self.assertEqual([(a["source"],a["target"]) for a in events if a["kind"]=="竖头落入撇"],[(2,4)])

    def test_parallel_disjoint(self):
        stem=outline((100,80),(146,80),(146,130),(100,130))
        events=locate([stem,self.pie],[[(123,127),(123,83)],self.lines[1]],self.labels)
        self.assertEqual(events,[])

    def test_thin_attached_film(self):
        stem=outline((100,80),(146,80),(146,510),(100,510),
                     (100,360),(40,345),(40,338),(100,352))
        pie=outline((100,360),(40,345),(10,280),(21,262),(49,309),(100,353))
        events=locate([stem,pie],[[(123,506),(123,83)],[(90,353),(48,332),(18,276)]],self.labels)
        self.assertTrue(any(e["kind"]=="细长碎边" and e["source"]==1 and
                            e["geometry"]=="交界处反折" for e in events))

    def test_sharp_diagonal_is_not_a_side_branch(self):
        base=outline((100,80),(146,80),(146,490),(100,380))
        pie=outline((100,380),(50,288),(20,300),(85,470),(130,556),(174,530),(146,490))
        sites=locate([base,pie],[[(123,422),(123,84)],[(150,535),(115,465),(35,293)]],self.labels)
        self.assertTrue(any(e.get("geometry")=="斜切端部" and e["source"]==1 for e in sites))
        self.assertFalse(any(e.get("geometry")=="交界处反折" for e in sites))

    def test_real_examples(self):
        # Character keys here address frozen regression data, never inference.
        source=BOOK/"recovered_review"
        if not (source/"manifest.json").exists():
            self.skipTest("optional bound review snapshots absent")
        for key,focus in (("稛",[10,11]),("鶐",[2,3])):
            for folder,expected in [("pass0",True),("fixed",False)]:
                glyph=json.loads((source/folder/f"glyphs/{key}.json").read_bytes())
                names=json.loads((source/folder/f"detail/{key}.json").read_bytes())["names"]
                def sites(g):
                    return locate(g["strokes"],g["medians"],names)
                found=sites(glyph)
                a,b = [shape(parse(glyph["strokes"][i-1])) for i in focus]
                self.assertEqual(any(e["kind"]=="竖头落入撇" and e["strokes"]==focus for e in found),expected,
                                 (key, folder, len(bands(a,True)),len(bands(b,True)),a.distance(b)<2))
                self.assertEqual(found,sites(dict(glyph,char="对")))


if __name__=="__main__":
    unittest.main()
