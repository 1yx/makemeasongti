"""Geometry tests for reconstruction, and separate tests of the saved strokes."""
from copy import deepcopy
from unittest import TestCase

from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union

from bench.book.bridge_flanks import rebuild
from bench.book.flank_test import side_arm
from bench.book.junction_revision import revision
from engine.outlines import parse, shape


def rect(x, y, right, top):
    return f"M {x} {y} L {right} {y} L {right} {top} L {x} {top} Z"


def outline(path):
    return shape(parse(path))


class Reconnect(TestCase):
    raw = ("M 20 200 L 200 200 L 200 40 L 260 40 L 260 200 L 440 200 "
           "L 440 232 L 260 232 L 260 400 L 200 400 L 200 232 L 20 232 Z")

    def crossing(self):
        bar = ("M 20 200 L 200 200 L 230 213 L 260 200 L 440 200 L 440 232 "
               "L 260 232 L 200 232 L 20 232 Z")
        return dict(char="十", strokes=[bar, rect(200, 40, 260, 400)],
                    medians=[[[24, 216], [434, 216]], [[230, 394], [230, 48]]])

    def test_crossing_restores_missing_shoulder_without_moving_the_pen(self):
        source = self.crossing()
        saved = deepcopy(source)
        result, info = revision(source, self.raw, rebuild)
        self.assertEqual(saved, source)
        self.assertEqual(info["changed_strokes"], [1])
        self.assertEqual(info["ink_difference_px2"], [0, 0])
        self.assertEqual(result["medians"], source["medians"])
        self.assertTrue(outline(result["strokes"][0]).equals(box(20, 200, 440, 232)))
        self.assertEqual(rebuild(result, self.raw), (result, []))

    def test_identity_and_distant_strokes_do_not_select_the_repair(self):
        original = self.crossing()
        fixed, _ = rebuild(original, self.raw)
        original["char"] = "甲"
        extra = rect(550, 550, 760, 584)
        original["strokes"].insert(0, extra)
        original["medians"].insert(0, [[560, 567], [750, 567]])
        changed, _ = rebuild(original, self.raw + " " + extra)
        self.assertEqual(changed["strokes"], [extra, *fixed["strokes"]])
        self.assertEqual(changed["medians"], original["medians"])

    def test_incomplete_crossing_or_uncovered_chord_is_left_for_review(self):
        for endpoint in (218, 240):
            source = self.crossing()
            source["medians"][1][-1][1] = endpoint
            self.assertEqual(rebuild(source, self.raw), (source, []))
        source = self.crossing()
        source["strokes"][1] = rect(210, 40, 260, 400)
        self.assertEqual(rebuild(source, self.raw), (source, []))

    def test_reciprocal_terminals_share_one_cut(self):
        raw = "M 20 130 L 220 130 L 400 130 L 400 170 L 220 170 L 20 170 Z"
        glyph = dict(char="一", strokes=[
            "M 20 130 L 220 130 L 228 150 L 220 170 L 20 170 Z",
            "M 220 130 L 400 130 L 400 170 L 220 170 L 228 150 Z"],
            medians=[[[24, 150], [214, 150]], [[238, 150], [394, 150]]])
        result, info = revision(glyph, raw, rebuild)
        a, b = map(outline, result["strokes"])
        self.assertTrue((a | b).equals(outline(raw)))
        self.assertTrue((a & b).equals(LineString([(220, 130), (220, 170)])))
        self.assertEqual(info["changed_strokes"], [1, 2])
        # A real gap between the strokes must never be filled by fiat.
        glyph["strokes"][1] = glyph["strokes"][1].replace("228 150", "238 150")
        self.assertEqual(rebuild(glyph, raw), (glyph, []))


class SavedEdge(TestCase):
    def test_narrowing_intrusion_between_two_neighbours(self):
        top = box(100, 188, 400, 212)
        # Two neighbouring strokes are separated by a thin tapering wedge.
        stem = box(38, 40, 100, 360)
        branch = Polygon([(112, 188), (100, 168), (130, 52), (200, 58), (156, 188)])
        paths = [LineString([(104, 200), (396, 200)]),
                 LineString([(72, 345), (72, 46)]),
                 LineString([(118, 184), (164, 58)])]
        wedge = Polygon([(100, 188), (112, 188), (100, 168)])
        damaged = [top | wedge, stem, branch]
        ink = unary_union(damaged)
        alert = side_arm(0, damaged, paths, ink)
        self.assertEqual(alert["strokes"], [1, 2, 3])
        self.assertGreaterEqual(len(alert["profiles_px"]), 3)
        self.assertIsNone(side_arm(0, [top, stem | wedge, branch], paths, ink))
        self.assertIsNone(side_arm(0, damaged, paths, ink - wedge))
        self.assertIsNone(side_arm(0, damaged[:2], paths[:2], ink))
