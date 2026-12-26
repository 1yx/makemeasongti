"""Two strokes can share an identical outline but enter the corner differently."""

import unittest

from songti.repair.rules import propose, stems
from songti.repair.shapes import poly


def frame(start, advance=170, *, offset=0, reverse_order=False):
    def point(x, y):
        return [x + offset, y - offset]

    def outline(*points):
        return "M " + " L ".join("{} {}".format(*point(*p)) for p in points) + " Z"

    post = outline((50, 20), (50, 200), (100, 200), (100, 20))
    roof = outline(
        (100, 200),
        (50, 200),
        (50, 245),
        (100, 230),
        (340, 230),
        (340, 50),
        (280, 50),
        (280, 200),
    )
    paths = [post, roof]
    tracks = [
        [point(75, 183), point(75, 40)],
        [point(*start), point(advance, 215), point(310, 215), point(310, 70)],
    ]
    if reverse_order:
        paths.reverse()
        tracks.reverse()
    return dict(strokes=paths, medians=tracks)


class FrameEntry(unittest.TestCase):
    def test_a_post_cannot_take_the_roofs_entry(self):
        for offset in (0, 317):
            for swap in (True, False):
                with self.subTest(offset=offset, swap=swap):
                    source = frame((75, 215), offset=offset, reverse_order=swap)
                    self.assertEqual(stems(source, ""), (source, []))

    def test_a_leftward_entry_does_not_support_a_rightward_roof(self):
        source = frame((120, 215), advance=80)
        self.assertEqual(stems(source, ""), (source, []))

    def test_an_entry_past_the_cap_allows_the_transfer(self):
        source = frame((120, 215))
        result, edits = stems(source, "")
        self.assertEqual(len(edits), 1)
        self.assertEqual(edits[0]["strokes"], [2, 1])
        self.assertEqual(result["medians"], source["medians"])
        post, roof = map(poly, source["strokes"])
        upright, turn = map(poly, result["strokes"])
        self.assertTrue(post.union(roof).equals(upright.union(turn)))
        self.assertEqual(turn.bounds[0], 100)
        self.assertEqual(upright.area - post.area, 1875)
        self.assertEqual(stems(result, ""), (result, []))

    def test_the_ink_and_entry_determine_the_cut_independent_of_the_target(self):
        extra = "M 400 20 L 435 20 L 435 180 L 400 180 Z"
        for x in (75, 120):
            with self.subTest(start=x):
                source = frame((x, 215))
                base, changes = propose(dict(char="甲", **source), "", ["stems"])
                other = dict(
                    char="乙",
                    strokes=[extra, *source["strokes"]],
                    medians=[[[418, 165], [418, 40]], *source["medians"]],
                )
                revised, more = propose(other, "", ["stems"])
                self.assertEqual(bool(changes), x == 120)
                self.assertEqual(revised["strokes"], [extra, *base["strokes"]])
                self.assertEqual(revised["medians"], other["medians"])
                self.assertEqual(len(changes), len(more))
                if more:
                    self.assertEqual(more[0]["events"][0]["strokes"], [3, 2])
