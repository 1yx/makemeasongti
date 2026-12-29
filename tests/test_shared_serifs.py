"""Synthetic sloping heads and level bars in font coordinates."""

import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

from shapely.geometry import LineString, Point, box
from shapely.ops import unary_union

from songti.cut.joins.shared_serifs import share_serifs, split_turns
from songti.geometry import parse, shape
from songti.infer import project_once
from songti.paths import commands

SWEEP = "M 200 400 L 260 390 C 251 235 211 115 30 -60 L 20 -50 Q 185 250 200 400 Z"
BAR = (
    "M 200 400 L 120 400 L -40 400 L -45 430 L 190 430 L 233 475 "
    "L 300 405 Q 295 399 288 397 Q 277 394 260 390 Z"
)
TRACE = [[[230, 395], [210, 240], [22, -52]], [[-35, 415], [288, 415]]]
DOT = "M -150 0 L -140 0 L -140 10 L -150 10 Z"
CROSS = "M 212 409 L 226 409 L 226 421 L 212 421 Z"


def filled(path):
    return shape(parse(path))


def rebuild(paths, names=("撇", "横"), lines=None, ink=None):
    if lines is None:
        lines = deepcopy(TRACE)
    merged = unary_union([filled(p) for p in paths]) if ink is None else ink
    return share_serifs(names, paths, lines, merged)


def shift(path):
    return " ".join(
        v
        for op, coords in commands(path)
        for v in (op, *(f"{0.75 * float(x) - 450:g}" for x in coords))
    )


class SharedSerifs(unittest.TestCase):
    def test_native_return_moves_to_sweep_and_bar_rolls_into_level_shaft(self):
        paths = [SWEEP, BAR]
        old = filled(SWEEP) | filled(BAR)
        lines = deepcopy(TRACE)
        self.assertEqual(rebuild(paths, lines=lines), [(1, 2)])
        self.assertEqual(lines[0][1:], TRACE[0][1:])
        self.assertEqual(lines[1][:-1], TRACE[1][:-1])
        self.assertGreater(lines[0][0][1], 400)
        self.assertLess(lines[1][-1][0], 300)
        self.assertTrue(LineString(lines[0]).intersects(LineString(lines[1])))
        for path, line in zip(paths, lines, strict=True):
            self.assertTrue(filled(path).covers(LineString(line)))
        sweep, bar = map(filled, paths)
        self.assertLess(((sweep | bar) ^ old).area, 1e-5)
        self.assertLess((bar - filled(BAR)).area, 1e-5)
        self.assertLess((filled(SWEEP) - sweep).area, 1e-5)
        self.assertTrue((sweep & bar).contains(Point(230, 414)))
        self.assertTrue((sweep - bar).contains(Point(258, 397)))
        self.assertIn("Q 295 399 288 397 Q 277 394 260 390", paths[0])
        self.assertIn("C 251 235 211 115 30 -60", paths[0])
        bar_start, curve, shaft, *_ = commands(paths[1])
        self.assertEqual(bar_start, ("M", ("300", "405")))
        self.assertEqual(curve[0], "Q")
        cx, cy, x, y = map(float, curve[1])
        self.assertAlmostEqual((300 - cx) * 6, (405 - cy) * 5)
        self.assertEqual((cy, x, y), (400, 274, 400))
        self.assertEqual(shaft, ("L", ("-40", "400")))
        keep = paths.copy()
        self.assertEqual(rebuild(paths), [])
        self.assertEqual(paths, keep)

    def test_exposed_edge_is_sampled_after_snapping_to_the_output_row(self):
        # At y=419.5 the edge is at 283.53. At y=420 it is at 282.97.
        # Rounding both coordinates separately would put x=283 outside.
        paths = [SWEEP, BAR.replace("430", "426").replace("233 475", "233 464")]
        lines = deepcopy(TRACE)
        self.assertEqual(rebuild(paths, lines=lines), [(1, 2)])
        self.assertEqual(lines[1][-1], [282, 420])
        self.assertTrue(filled(paths[1]).covers(LineString(lines[1])))

    def test_unresolved_turn_with_a_shared_sloping_seam_needs_another_layout(self):
        paths = [BAR, DOT, SWEEP]
        names = ["横", "点", "横撇"]
        self.assertEqual(split_turns(names, paths, [3]), [(1, 3)])
        self.assertEqual(split_turns(names, paths, [1]), [])
        self.assertEqual(split_turns(["横", "点", "撇"], paths, [3]), [])
        self.assertEqual(split_turns(["横折", "横"], [SWEEP, BAR], [1]), [(2, 1)])
        self.assertEqual(split_turns(names, [BAR, DOT, shift(SWEEP)], [3]), [])
        self.assertEqual(
            split_turns(names, [BAR.replace("120 400", "120 450"), DOT, SWEEP], [3]), []
        )
        self.assertEqual(paths, [BAR, DOT, SWEEP])

    def test_translated_scaled_and_nonadjacent_strokes(self):
        lines = [[[0.75 * x - 450, 0.75 * y - 450] for x, y in seq] for seq in TRACE]
        paths = [DOT, shift(SWEEP), shift(DOT), shift(BAR)]
        unrelated = [[-149, 5], [-142, 5]]
        names = ["点", "撇", "点", "横"]
        self.assertEqual(
            rebuild(paths, names, [unrelated, lines[0], unrelated, lines[1]]), [(2, 4)]
        )
        self.assertEqual([paths[0], paths[2]], [DOT, shift(DOT)])

    def test_opposite_winding_and_implicit_closures(self):
        reverse = [
            "M 200 400 Q 185 250 20 -50 L 30 -60 C 211 115 251 235 260 390 Z",
            "M 260 390 Q 277 394 288 397 Q 295 399 300 405 L 233 475 "
            "L 190 430 L -45 430 L -40 400 L 200 400 Z",
        ]
        expected = [SWEEP, BAR]
        self.assertEqual(rebuild(expected), [(1, 2)])
        self.assertEqual(rebuild(reverse), [(1, 2)])
        for a, b in zip(reverse, expected, strict=True):
            self.assertLess((filled(a) ^ filled(b)).area, 1e-5)

    def test_missing_ink_and_a_third_owner_block_the_change(self):
        pair = [SWEEP, BAR]
        ink = (filled(SWEEP) | filled(BAR)) - box(225, 413, 227, 415)
        self.assertEqual(rebuild(pair, ink=ink), [])
        paths = [*pair, CROSS]
        self.assertEqual(rebuild(paths, ["撇", "横", "点"], [*TRACE, [[215, 415], [220, 415]]]), [])
        self.assertEqual(paths, [SWEEP, BAR, CROSS])

    def test_directions_and_uncertain_or_degenerate_geometry(self):
        down, across = TRACE
        for paths, lines in (
            ([SWEEP, BAR], [[], across]),
            ([SWEEP, BAR], [down, across[:1]]),
            ([SWEEP, BAR], [down[::-1], across]),
            ([SWEEP, BAR], [down, across[::-1]]),
            ([SWEEP, BAR], [down[:2], across]),
            ([SWEEP, BAR.replace("295 399", "295 405")], TRACE),
            ([SWEEP, BAR.replace("190 430", "220 430")], TRACE),
            ([SWEEP, BAR.replace("260 390", "261 390")], TRACE),
            ([SWEEP, BAR.split("300 405")[0] + "300 405 Q 265 400 260 390 Z"], TRACE),
            ([SWEEP, BAR.replace("233 475", "233 430")], TRACE),
            ([SWEEP, BAR + " " + DOT], TRACE),
        ):
            with self.subTest(paths=paths, lines=lines):
                before = paths.copy()
                self.assertEqual(rebuild(paths, lines=deepcopy(lines)), [])
                self.assertEqual(before, paths)

    def test_other_names_and_already_covered_heads_are_untouched(self):
        self.assertEqual(rebuild([SWEEP, BAR], names=("竖", "横")), [])
        self.assertEqual(rebuild([SWEEP, BAR], names=("撇", "提")), [])
        self.assertEqual(rebuild([BAR, SWEEP], names=("横", "撇"), lines=TRACE[::-1]), [])
        self.assertEqual(rebuild([SWEEP.replace("200 400 L", "200 400 L 210 440 L"), BAR]), [])

    def test_clipped_segmented_and_cubic_returns_remain_on_the_sweep(self):
        bevel = BAR.split("300 405")[0].replace("233 475", "233 475 L 266.5 440")
        for native, new in (
            ("300 405 L 300 401 L 290 397 L 260 390", "300 405 Q 300 400 274 400"),
            ("300 405 L 285 395 Q 276 392 260 390", "300 405 Q 292.5 400 274 400"),
            ("300 405 C 295 399 288 397 260 390", "300 405 Q 295.833333333333 400 274 400"),
            ("300 400 Q 291 398 260 390", "300 400"),
            ("300 405 Q 273 400 260 390", "300 405 Q 273 400 270 400"),
        ):
            with self.subTest(native=native):
                bar = bevel + native + " Z"
                paths = [SWEEP, bar]
                self.assertEqual(rebuild(paths), [(1, 2)])
                self.assertIn(native, paths[0])
                self.assertTrue(paths[1].startswith(f"M {new} L -40 400"))
                old = filled(SWEEP) | filled(bar)
                sweep, flat = map(filled, paths)
                self.assertLess(((sweep | flat) ^ old).area, 1e-5)
                self.assertLess((flat - filled(bar)).area, 1e-5)
                self.assertEqual(rebuild(paths), [])

    def test_near_miss_keeps_the_peak_on_the_bar(self):
        near = [SWEEP.replace("185 250", "133.2 250"), BAR]
        self.assertEqual(rebuild(near), [(1, 2)])
        self.assertFalse(filled(near[0]).covers(Point(233, 475)))
        self.assertTrue(filled(near[1]).covers(Point(233, 475)))
        far = [SWEEP.replace("185 250", "131 250"), BAR]
        self.assertEqual(rebuild(far), [])

    def test_two_contacts_in_one_glyph(self):
        paths = [SWEEP, BAR, shift(SWEEP), shift(BAR)]
        lines = deepcopy(TRACE) + [
            [[0.75 * x - 450, 0.75 * y - 450] for x, y in seq] for seq in TRACE
        ]
        names = ("撇", "横", "撇", "横")
        self.assertEqual(rebuild(paths, names, lines), [(1, 2), (3, 4)])
        self.assertEqual(rebuild(paths, names, lines), [])

    def test_split_seam_across_closure_and_dot_sharing_only_an_edge(self):
        tip = "M 300 405 L 260 390 L 285 370 L 315 388 Z"
        lines = [*TRACE, [[307, 390], [283, 379]]]
        # Two inserted points divide the common seam. Only rounding noise is safe.
        for y, expected in (("392.50000004", [(1, 2)]), ("392.6", [])):
            sweep = SWEEP.replace("M 200 400", f"M 230 395 L 245 {y}")
            bar = BAR.split("Q")[0] + f"L 260 390 L 245 {y} L 230 395 Z"
            paths = [sweep, bar, tip]
            self.assertEqual(rebuild(paths, ("撇", "横", "点"), deepcopy(lines)), expected)
            old = filled(sweep) | filled(bar)
            new_sweep, flat, dot = map(filled, paths)
            self.assertLess(((new_sweep | flat) ^ old).area, 1e-5)
            self.assertEqual((new_sweep & dot).area, 0)
            self.assertEqual(paths[2], tip)
            if not expected:
                self.assertEqual(paths, [sweep, bar, tip])

    def test_clipping_wall_limits_sweep_without_moving_the_third_contour(self):
        # A dot hides the actual right tip. A reconstruction all the way to
        # the visible upper corner would put a spike on the falling stroke.
        clipped = BAR.split("300 405")[0] + "280 426 L 275 394 L 260 390 Z"
        dot = "M 280 426 L 275 394 L 330 368 L 335 430 Z"
        original = [SWEEP, clipped, dot]
        paths = original.copy()
        lines = [deepcopy(TRACE[0]), [[-35, 415], [268, 415]], [[304, 425], [314, 390]]]
        self.assertEqual(rebuild(paths, ("撇", "横", "点"), lines), [(1, 2)])
        self.assertEqual(paths[-1], dot)
        a, b, c = map(filled, paths)
        self.assertFalse(a.covers(Point(280, 426)))
        self.assertEqual(b.bounds[1], 400)
        self.assertLess((a & c).area, 1e-5)
        self.assertLess(((a | b) ^ (filled(SWEEP) | filled(clipped))).area, 1e-5)

    def test_no_partial_edit_when_a_contact_cannot_be_traced(self):
        old = deepcopy(TRACE)
        old[0][1] = [400, 240]
        lines = deepcopy(old)
        paths = [SWEEP, BAR]
        self.assertEqual(rebuild(paths, lines=lines), [])
        self.assertEqual(paths, [SWEEP, BAR])
        self.assertEqual(lines, old)

    def test_project_once_is_independent_of_character_and_records_one_based_slots(self):
        native = SimpleNamespace(path="source", shape=filled(SWEEP) | filled(BAR))
        results = []
        for char in ("甲", "乙"):
            glyph = dict(char=char, strokes=[SWEEP, BAR], medians=deepcopy(TRACE))
            with (
                patch("songti.cut.library.active_library") as library,
                patch(
                    "songti.cut.split.project", return_value=({}, dict(donors=[], unresolved=[]))
                ),
                patch("songti.cut.roles.align_roles", return_value=[]),
                patch("songti.infer.fitter") as worker,
            ):
                lib = library.return_value
                lib.sequences = {char: [("撇",), ("横",)]}
                lib.ink.return_value = native
                worker.return_value.fit.return_value = dict(glyph=glyph, fallback=[], reversed=[])
                drawing, trace = project_once(char, "fast")
            self.assertEqual(trace["shared_serifs"], [(1, 2)])
            self.assertEqual(drawing["char"], char)
            self.assertEqual(filled(drawing["strokes"][1]).bounds[1], 400)
            results.append((drawing["strokes"], drawing["medians"]))
        self.assertEqual(*results)
