import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path("engine").resolve()))
from audit import ownership_risks
from engine.crossing_audit import crossing_risks
from engine.width_transition import evidence, recover
from ownership import inspect


class CrossingAudit(unittest.TestCase):
    # One rail shifts by 5 and the other by 1 in the same direction.
    stem = box(195, 0, 255, 230).union(box(200, 230, 256, 500))
    bar = box(0, 200, 265, 230)
    ink = bar.union(stem)
    correct = Polygon([(195, 0), (255, 0), (255, 200), (256, 230),
                       (256, 500), (200, 500), (200, 230), (195, 200)])
    notch = Polygon([(204, 230), (224, 219), (248, 230)])

    def test_compound_local_band_and_same_direction_rails(self):
        # A longer horizontal elsewhere on the same contour is irrelevant.
        compound = unary_union([self.bar, box(0, 200, 40, 700), box(0, 670, 500, 700)])
        parts = [compound.difference(self.notch), self.stem]
        fixed, log = inspect(["撇折", "竖"], parts, apply=True)
        self.assertTrue(any("按上下笔宽" in hit["rule"] for hit in log))
        self.assertTrue(fixed[0].equals(compound))
        self.assertTrue(fixed[1].equals(self.correct))
        self.assertTrue(unary_union(parts).equals(unary_union(fixed)))
        self.assertEqual(len(evidence(fixed[1], [fixed[0]])), 1)
        self.assertFalse(inspect(["撇折", "竖"], fixed, apply=True)[1])

    def test_independent_verdict_identifies_the_bad_participant(self):
        for bar, stem, ids in (
            (self.bar, self.correct, []),
            (self.bar, self.stem, [2]),
            (self.bar.difference(self.notch), self.correct, [1]),
            (self.bar.difference(self.notch), self.stem, [2, 1]),
        ):
            with self.subTest(ids=ids):
                hits = crossing_risks([bar, stem], self.ink)
                self.assertEqual([h["strokes"][0] for h in hits], ids)
        with patch("ownership.width_transition", side_effect=AssertionError):
            hits = ownership_risks(["撇折", "竖"], [self.bar, self.stem], ink=self.ink)
            self.assertEqual(hits[0]["strokes"], [2])
            self.assertEqual(hits[0]["corners"], [(200,230), (256,230), (255,200), (195,200)])

    def test_shoulder_at_top_right_corner(self):
        bar = Polygon([(0,200), (350,200), (300,270), (255,231), (200,230), (0,230)])
        stem = box(195,0,255,230).union(box(200,230,255,500))
        ink = bar.union(stem)
        self.assertEqual(crossing_risks([bar,stem], ink)[0]["strokes"], [2])
        fixed = recover(bar,stem,(200,230))
        self.assertTrue(fixed[0].equals(bar))
        self.assertFalse(crossing_risks(fixed, ink))

    def test_constant_width_and_ambiguous_arms(self):
        straight = box(200,0,255,500)
        self.assertFalse(crossing_risks([self.bar,straight], self.bar.union(straight)))
        clipped = straight.difference(box(200,200,205,230))
        self.assertTrue(crossing_risks([self.bar,clipped], self.bar.union(straight)))
        # Two terminal contacts cannot prove one through stroke.
        top, foot = box(200,230,255,500), box(200,0,255,200)
        self.assertFalse(crossing_risks([self.bar,top,foot], self.bar.union(straight)))
        self.assertFalse(crossing_risks([self.bar,top], self.bar.union(top)))
        self.assertFalse(crossing_risks([self.bar,self.stem], self.ink.difference(self.notch)))
        self.assertFalse(crossing_risks([self.bar,self.stem,self.notch], self.ink))

    def test_no_translation_or_excessive_drift(self):
        for left in (199, 204):
            moved = box(195,0,255,230).union(box(left,230,259,500))
            self.assertIsNone(recover(box(0,200,500,230),moved,(200,230)))
