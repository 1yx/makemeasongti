import unittest
from itertools import pairwise

from songti.repair.rows import rebuild
from songti.repair.rules import propose


def box(x, y, r, top):
    return f"M {x} {y} L {r} {y} L {r} {top} L {x} {top} Z"


def drawing(levels, *, shaft=120, offset=0, extra=False):
    paths, tracks = [], []
    for n, y in enumerate(levels):
        y += offset
        paths.append(box(0, y - 5, 240, y + 5))
        tracks.append([[8, y], [225, y]])
        if n == 0 and extra:
            paths.append(box(300, 0, 325, 25))
            tracks.append([[304, 20], [321, 4]])
    paths.append(box(shaft - 5, offset, shaft + 5, 350 + offset))
    tracks.append([[shaft, offset + 345], [shaft, offset + 5]])
    return dict(strokes=paths, medians=tracks)


class CrossingRows(unittest.TestCase):
    def test_each_neighbor_exchange_moves_the_outline_with_its_track(self):
        for count in [3, 4, 5, 6]:
            rows = list(range(300, 300 - count * 45, -45))
            for i, j in pairwise(range(count)):
                with self.subTest(count=count, pair=(i, j)):
                    swapped = rows.copy()
                    swapped[i], swapped[j] = swapped[j], swapped[i]
                    original = drawing(swapped)
                    result, events = rebuild(original, "")
                    self.assertEqual(result, drawing(rows))
                    self.assertEqual(events[0]["strokes"], [i + 1, j + 1])
                    self.assertEqual(events[0]["posts"], [count + 1])
                    self.assertEqual(original, drawing(swapped))
                    self.assertEqual(rebuild(result, ""), (result, []))

    def test_unrelated_strokes_translation_and_identifier_do_not_select_a_swap(self):
        for char, dx in [("甲", 0), ("乙", -620)]:
            with self.subTest(char=char):
                source = dict(char=char, **drawing([240, 80, 160], extra=True, offset=dx))
                expected = dict(char=char, **drawing([240, 160, 80], extra=True, offset=dx))
                result, events = propose(source, "", ["rows"])
                self.assertEqual(result, expected)
                self.assertEqual(events[0]["events"][0]["strokes"], [3, 4])

    def test_contact_at_an_end_does_not_establish_a_traversal(self):
        for x in (8, 9, 231, 280):
            source = drawing([240, 80, 160], shaft=x)
            self.assertEqual(rebuild(source, ""), (source, []))

    def test_other_rows_must_establish_a_coherent_direction_and_spacing(self):
        for rows in ([80, 160], [80, 160, 240], [240, 80, 120], [230, 80, 80]):
            source = drawing(rows)
            self.assertEqual(rebuild(source, ""), (source, []))

    def test_the_post_cannot_be_interleaved_with_the_rows(self):
        source = drawing([240, 80, 160])
        for values in source.values():
            values.insert(1, values.pop())
        self.assertEqual(rebuild(source, ""), (source, []))

    def test_ink_and_directed_tracks_must_agree(self):
        source = drawing([240, 80, 160])
        source["strokes"][0] = box(0, 235, 93, 245)
        self.assertEqual(rebuild(source, ""), (source, []))
        source = drawing([240, 80, 160])
        source["medians"][1].reverse()
        self.assertEqual(rebuild(source, ""), (source, []))
