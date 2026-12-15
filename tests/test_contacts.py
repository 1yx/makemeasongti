import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path("engine").resolve()))
from contacts import stem_contact
from outlines import parse, shape
from shapely.geometry import box


class StemContact(unittest.TestCase):
    def setUp(self):
        self.ink = shape(
            parse(json.loads(Path("data/font-inputs/4e54.json").read_text())["path"])
        )
        self.refs = [
            shape(parse(s))
            for s in json.loads(Path("data/reviewed/乔.json").read_text())["strokes"]
        ]
        self.names = ["平撇", "横", "撇", "捺", "撇", "竖"]

    def test_recover_head_even_if_projection_stops_early(self):
        projections = self.refs[:4] + [
            s.intersection(box(0, -100, 1000, 340)) for s in self.refs[4:]
        ]
        for i, a, b in [
            (4, (323.584, 388.096), (326.656, 391.168)),
            (5, (710.656, 373.76), (724.992, 360.448)),
        ]:
            for u, v in [(a, b), (b, a)]:
                g = stem_contact(self.ink, u, v, projections, self.names)
                self.assertIsNotNone(g)
                self.assertLess(g.symmetric_difference(self.refs[i]).area, 0.01)

    def test_reject_ambiguous_or_wrong_edge(self):
        a, b = (710.656, 373.76), (724.992, 360.448)
        self.assertIsNone(
            stem_contact(
                self.ink, a, b, self.refs + [self.refs[-1]], self.names + ["竖"]
            )
        )
        self.assertIsNone(
            stem_contact(self.ink, b, (691.2, 344.064), self.refs, self.names)
        )
