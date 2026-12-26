"""Independent checks on an earlier frozen reading and progressive ink."""
from unittest import TestCase
import numpy as np

from bench.book.print_motion import observation
from bench.book.film_details import corner
from bench.book.source_pairs import larger_rail, shifted_pair, unpaired_insertion
from bench.book.movie_reading import read_pen,translate
from bench.book.witness import confirm_sequence
from engine.quad_audit import compare_lines


class MovieTest(TestCase):
    def test_only_fresh_ink_counts(self):
        layer=np.zeros((300,300),dtype=bool)
        layer[40:50,30:85]=True
        right=layer.copy()
        right[40:50,85:140]=True
        row=observation([layer,layer.copy(),right])
        self.assertEqual(row["areas"],[550,550])
        self.assertEqual(row["times"],[0,2])
        line,source=read_pen(row,"1")
        self.assertGreater(line[-1][0],line[0][0])
        backwards=right & ~layer
        self.assertNotIn("axes",translate([observation([backwards,right])],"1","",{}))

    def test_one_frame_does_not_prove_a_turn(self):
        mask=np.zeros((300,300),bool)
        mask[11:15,10:60]=1
        sample=observation([mask])
        self.assertIsNone(read_pen(sample,"5"))
        self.assertEqual(read_pen(sample,"1")[1],"笔形与规范方向")
        self.assertNotIn("axes",translate([sample],"2","",{}))
        self.assertNotIn("axes",translate([sample],"11","",{}))

    def test_reverse_or_misplaced_reference_is_not_a_vote(self):
        lines=[[[20,500],[280,500]],[[350,320],[560,320]]]
        frozen=dict(code="11",axes=lines)
        self.assertTrue(confirm_sequence(frozen,"11",lines,None,[]))
        self.assertIsNone(confirm_sequence(frozen,"12",lines,None,[]))
        self.assertIsNone(confirm_sequence(frozen,"11",lines[::-1],None,[]))
        self.assertIsNone(confirm_sequence(frozen,"11",[lines[0][::-1],lines[1]],None,[]))
        swapped=lines[::-1]
        self.assertTrue(confirm_sequence(frozen,"11",lines,swapped,compare_lines(lines,swapped)))
        self.assertIsNone(confirm_sequence(frozen,"11",lines,swapped,compare_lines(lines,lines)))

    def test_two_frames_establish_the_order_of_a_corner(self):
        first = np.zeros((300, 300), bool)
        first[16:24, 18:98] = True
        right = first.copy()
        right[22:128, 90:98] = True
        left = first.copy()
        left[22:80, 18:26] = True
        line, _ = corner([first, right])
        self.assertLess(line[0][0], line[1][0])
        self.assertEqual(line[1][1], line[0][1])
        self.assertLess(line[-1][1], line[1][1])
        self.assertIsNone(corner([first, first]))
        self.assertIsNone(corner([first, left]))
        self.assertIsNone(corner([right, first]))
        down, _ = corner([first.T, right.T])
        self.assertLess(down[1][1], down[0][1])
        self.assertGreater(down[-1][0], down[1][0])


class ExternalEvidence(TestCase):
    top = [[60, 840], [920, 840]]
    base = [[80, 40], [900, 40]]

    def test_an_extra_pen_does_not_excuse_a_reversed_axis(self):
        axes = [self.top, [[200, 500], [450, 500]], self.base]
        other = [[450, 465], [200, 465]]
        teaching = [self.top, axes[1], other, self.base]

        def proof(changed):
            shot = dict(pairs=compare_lines(changed, teaching), ref_count=len(teaching))
            return unpaired_insertion(shot, teaching, axes, compare_lines(changed, axes), "111")

        output = [self.top, other[::-1], self.base]
        proof_row = proof(output)
        self.assertEqual((proof_row["stroke"], proof_row["reference_only"]), (2, 3))
        self.assertIsNone(proof([self.top, other, self.base]))
        self.assertIsNone(proof(axes))

    def test_horizontal_layout_difference_requires_four_consistent_sources(self):
        def bars(first, second):
            return [self.top, [[first, 520], [first, 460]],
                    [[second, 450], [second, 390]], self.base]

        a, b = bars(240, 430), bars(430, 240)
        regional, recording = bars(232, 446), bars(446, 249)

        def proof(output, movie):
            shot = dict(pairs=compare_lines(output, b), ref_count=len(b))
            return shifted_pair(shot, b, a, compare_lines(output, a), "1221",
                                output, regional, movie)

        self.assertEqual(proof(a, recording)["strokes"], [2, 3])
        self.assertIsNone(proof(a, regional))
        self.assertIsNone(proof([self.top, a[1][::-1], a[2], self.base], recording))
        self.assertIsNone(proof([self.top, a[2], a[1], self.base], recording))

    def test_a_long_bar_requires_an_independent_equally_directed_rail(self):
        hand = dict(axes=[self.top, [[300, 450], [660, 450]], self.base], code="111")
        prior = [self.top, [[80, 450], [900, 450]], self.base]
        longer = larger_rail(hand, prior)
        self.assertEqual(longer["through_bars"][0]["number"], 2)
        self.assertGreater(len(longer["axes"][1]), 2)
        self.assertIs(larger_rail(hand, [self.top, prior[1][::-1], self.base]), hand)
        self.assertIs(larger_rail(hand, [self.top, [[80, 570], [900, 570]], self.base]), hand)
