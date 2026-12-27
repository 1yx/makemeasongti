"""A replay of the 袴 junction with synthetic contours and independent controls."""

import unittest
from unittest.mock import patch

import numpy as np
from shapely.geometry import LineString, box

from songti.cut import mesh
from songti.cut.joins.stepped_caps import stepped_caps
from songti.geometry import parse, shape
from songti.inspect.passage import warnings
from songti.repair.rules import DEFAULT, propose

# In the y-up frame the falling edge is y = x + 110. The bad vertical
# adds a 12 by 12 triangle over it. The composite is identical either way.
SWEEP = "M 0 110 L 72 182 L 132 242 L 260 370 L 260 410 L 0 150 Z"
STEM = "M 72 -100 L 72 194 L 84 194 L 132 242 L 132 -100 Q 102 -120 72 -100 Z"
CLEAN = "M 72 -100 L 72 182 L 132 242 L 132 -100 Q 102 -120 72 -100 Z"
INK = "M 0 110 L 72 182 L 72 -100 Q 102 -120 132 -100 L 132 242 L 260 370 L 260 410 L 0 150 Z"
LINES = [[[230, 360], [20, 150]], [[102, 211], [102, -90]]]


def fill(path):
    return shape(parse(path))


def reports(paths, medians, ink=INK):
    return list(warnings(list(map(fill, paths)), list(map(LineString, medians)), fill(ink)))


class StemLanding(unittest.TestCase):
    def test_refine_and_default_revision_reach_the_same_seam(self):
        parts = [fill(SWEEP), fill(STEM)]
        draft = (parts, [], list(map(np.array, LINES)), [], [], [], fill(INK))
        with (
            patch.object(mesh, "seq", return_value=[("撇",), ("竖",)]),
            patch.object(mesh, "active_library") as library,
        ):
            library.return_value.ink.return_value.loops = parse(INK)
            result, changes = mesh.refine("甲", draft)
        self.assertEqual(changes[-1]["strokes"], [2, 1])
        self.assertTrue(result[0][0].equals(fill(SWEEP)))
        self.assertTrue(result[0][1].equals(fill(CLEAN)))

        source = dict(char="乙", strokes=[SWEEP, STEM], medians=LINES)
        drawing, changes = propose(source, INK, DEFAULT.split(","))
        self.assertEqual([c["method"] for c in changes], ["stepped-caps"])
        self.assertEqual(drawing["strokes"], [SWEEP, CLEAN])

    def test_mesh_and_saved_drawing_preserve_the_ink(self):
        self.assertIn("stepped-caps", DEFAULT.split(","))
        source = [fill(SWEEP), fill(STEM)]
        self.assertEqual(source[0].intersection(source[1]).area, 72)
        self.assertAlmostEqual(((source[0] | source[1]) ^ fill(INK)).area, 0)
        for parts in (source, [p.reverse() for p in source]):
            (cap,) = stepped_caps(parts, fill(INK))
            self.assertEqual((cap.stem, cap.neighbor), (1, 0))
            self.assertTrue(cap.outline.equals(fill(CLEAN)))
            self.assertAlmostEqual(((cap.outline | parts[0]) ^ fill(INK)).area, 0)
            self.assertEqual(cap.outline.intersection(parts[0]).area, 0)
        for char, extra in (("袴", False), ("乙", True)):
            paths = [SWEEP, STEM]
            lines = LINES
            if extra:
                paths = ["M 400 0 L 420 0 L 420 200 L 400 200 Z", *paths]
                lines = [[[410, 195], [410, 10]], *lines]
            source = dict(char=char, strokes=paths, medians=lines)
            new, edits = propose(source, INK, ["stepped-caps"])
            self.assertEqual(edits[0]["events"][0]["strokes"], [len(paths), len(paths) - 1])
            self.assertEqual(new["strokes"], [*paths[:-1], CLEAN])
            self.assertEqual(new["medians"], lines)
            self.assertEqual(source["strokes"][-1], STEM)
            self.assertEqual(propose(new, INK, ["stepped-caps"]), (new, []))

    def test_no_transfer_without_unambiguous_ink_and_an_intact_median(self):
        sweep, stem, ink = map(fill, (SWEEP, STEM, INK))
        for parts, raw in (
            ([stem], ink),
            ([sweep, stem], box(-100, -200, 500, 500)),
            ([sweep, stem], ink - box(73, 190, 74, 192)),
            ([sweep, stem, box(73, 188, 76, 193)], ink),
            ([sweep, fill(STEM.replace("84 194", "88 194"))], ink),
            ([sweep, fill(CLEAN)], ink),
        ):
            self.assertFalse(list(stepped_caps(parts, raw)))
        risk = dict(char="乙", strokes=[SWEEP, STEM], medians=[LINES[0], [[74, 192], [74, 10]]])
        self.assertEqual(propose(risk, INK, ["stepped-caps"]), (risk, []))

    def test_independent_inspection_reports_only_the_intruding_stroke(self):
        for order in ((0, 1), (1, 0)):
            paths = [[SWEEP, STEM][i] for i in order]
            lines = [LINES[i] for i in order]
            (issue,) = reports(paths, lines)
            self.assertEqual(issue["kind"], "竖首侵入相邻斜笔")
            self.assertEqual(issue["strokes"], [order.index(1) + 1])
            self.assertEqual(issue["neighbor"], order.index(0) + 1)
            self.assertEqual(issue["geometry"]["ink_units"], 72)
        # Independently authored clean control, not the generator's output.
        self.assertFalse(reports([SWEEP, CLEAN], LINES))

    def test_inspector_also_finds_a_curved_bulge_beyond_the_cutters_scope(self):
        bulge = STEM.replace("L 84 194", "Q 78 197 84 194")
        self.assertFalse(list(stepped_caps([fill(SWEEP), fill(bulge)], fill(INK))))
        (issue,) = reports([SWEEP, bulge], LINES)
        self.assertEqual(issue["strokes"], [2])

    def test_keep_crossings_and_real_pen_contacts(self):
        crossing = "M 72 -100 L 72 365 L 132 365 L 132 -100 Z"
        upright = [[102, 355], [102, -90]]
        combined = fill(SWEEP).union(fill(crossing))
        pairs = [fill(SWEEP), fill(crossing)]
        self.assertFalse(list(stepped_caps(pairs, combined)))
        self.assertFalse(
            list(warnings(pairs, [LineString(LINES[0]), LineString(upright)], combined))
        )
        self.assertFalse(reports([SWEEP, CLEAN], LINES))
