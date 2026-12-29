"""Crossing geometry from simple strokes, without a font or a donor library."""

from itertools import combinations
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import numpy as np
from shapely.affinity import affine_transform
from shapely.geometry import LineString, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from songti.cut import mesh
from songti.cut.projection import Projection


def cut(parts, char="甲", *, seams=(), guides=None):
    ink = unary_union(parts)
    loops = []
    for poly in getattr(ink, "geoms", [ink]):
        points = np.array(orient(poly, -1).exterior.coords)[:-1]
        loops.append((points, poly, (), points))
    native = SimpleNamespace(
        shape=ink, loops=loops, nodes=np.vstack([row[0] for row in loops]), mask=None
    )
    projected = Projection([], [], [], [np.array(s) for s in seams], {})
    if guides is None:
        guides = [*AXES, SWEEP_AXIS][: len(parts)]
    with (
        patch.object(mesh, "active_library") as library,
        patch.object(mesh, "seq", return_value=[("横",), ("竖",), ("撇",)][: len(parts)]),
        patch.object(mesh, "project_donors", return_value=projected),
        patch.object(mesh, "straighten", side_effect=lambda _, strokes, *_args: strokes),
        patch.object(mesh, "_register", return_value=(parts, guides, lambda p: p)),
    ):
        library.return_value.ink.return_value = native
        return mesh.attempt(char, mesh.Mode.STANDARD)


BAR = box(10, 230, 500, 262)
STEM = box(200, 10, 264, 490)
CORNERS = ((200, 230), (200, 262), (264, 230), (264, 262))
DIAGONAL = (CORNERS[0], CORNERS[3])
AXES = [[(10, 246), (500, 246)], [(232, 10), (232, 490)]]
SWEEP_AXIS = [(200, 210), (70, 80)]


class CrossingMesh(TestCase):
    def test_whole_crossing_goes_to_both_strokes(self):
        for char, transform, extra in (
            ("甲", [1, 0, 0, 1, 0, 0], []),
            ("乙", [1, 0.25, 0, 1, 0, 0], [box(560, 520, 590, 580)]),
        ):
            parts = [affine_transform(g, transform) for g in [BAR, STEM]] + extra
            guides = [affine_transform(LineString(g), transform).coords for g in AXES]
            if extra:
                guides.append([(575, 520), (575, 580)])
            for _ in range(2):
                result, _, _, _, edges, faces, _ = cut(parts, char, guides=guides)
                self.assertEqual(len(edges), 4)
                self.assertEqual(len(faces), 5 + len(extra))
                self.assertTrue(any(f.equals(parts[0] & parts[1]) for f in faces))
                for actual, want in zip(result, parts, strict=True):
                    self.assertTrue(actual.equals(want))

    def test_nearby_tip_does_not_turn_the_lower_rail_into_a_diagonal(self):
        # The sweep conceals the bottom left corner of the true overlap.
        # The two visible ends of the horizontal are beyond the usual reach.
        sweep = Polygon([(152, 230), (200, 230), (200, 180), (70, 80)])
        result, _, _, _, edges, faces, _ = cut([BAR, STEM, sweep])
        self.assertIn(((152, 230), (264, 230)), edges)
        self.assertIn(((200, 180), (264, 230)), edges)
        self.assertNotIn(((200, 180), (264, 262)), edges)
        self.assertNotIn(((200, 262), (264, 230)), edges)
        self.assertTrue(any(f.equals(BAR & STEM) for f in faces))
        for actual, expected in zip(result, [BAR, STEM, sweep], strict=True):
            self.assertTrue(actual.equals(expected))

    def test_extended_rail_must_not_cut_an_adjacent_seam(self):
        sweep = Polygon([(152, 230), (200, 230), (200, 180), (70, 80)])
        ink = unary_union([BAR, STEM, sweep])
        points = np.asarray(orient(ink, -1).exterior.coords)[:-1]
        _, tangents = mesh.inward_corners([(points, ink, (), points)])
        a, b, c, d = ((200, 180), (200, 262), (264, 230), (264, 262))
        edges = {e: "junction" for e in combinations((a, b, c, d), 2)}
        edges[((152, 230), a)] = "junction"
        neighbour = ((180, 215), (180, 247))
        edges[neighbour] = "native-contact"

        mesh._drop_crossing_diagonals(
            ink,
            edges,
            [(a, b), (b, d), (c, d)],
            tangents,
            [BAR, STEM, sweep],
            [*AXES, SWEEP_AXIS],
            mesh.Mode.STANDARD,
        )

        self.assertNotIn(((152, 230), c), edges)
        self.assertEqual(edges[neighbour], "native-contact")
        self.assertTrue({(a, b), (a, c), (b, d), (c, d)} <= edges.keys())

    def test_donor_boundary_and_terminal_contact_survive(self):
        _, _, _, _, edges, _, _ = cut([BAR, STEM], seams=[DIAGONAL])
        self.assertEqual(edges[DIAGONAL], "transfer")
        stem = box(200, 20, 264, 230)
        _, _, _, _, edges, faces, _ = cut([BAR, stem])
        self.assertIn(((200, 230), (264, 230)), edges)
        self.assertEqual(len(faces), 2)

    def test_protect_real_edges_constraints_and_uncertain_ownership(self):
        a, b, c, d = CORNERS
        aligned = [(a, c), (b, d), (a, b), (c, d)]
        anchor = {((220, 230), (220, 262)): "native-contact"}
        for seams, extra, shapes, ink in (
            (aligned + [DIAGONAL], {}, [BAR, STEM], BAR | STEM),
            (aligned, anchor, [BAR, STEM], BAR | STEM),
            (aligned[:2], {}, [BAR, STEM], BAR | STEM),
            (aligned, {}, [BAR], BAR | STEM),
            (aligned, {}, [BAR, STEM, BAR], BAR | STEM),
            (aligned, {}, [BAR, STEM], (BAR | STEM) - box(210, 238, 215, 248)),
        ):
            edges = {pair: "junction" for pair in combinations(CORNERS, 2)}
            edges.update(extra)
            original = edges.copy()
            guides = [*AXES, AXES[0]][: len(shapes)]
            mesh._drop_crossing_diagonals(ink, edges, seams, {}, shapes, guides, mesh.Mode.STANDARD)
            self.assertEqual(edges, original)

    def test_two_projections_must_traverse_different_pairs_of_sides(self):
        cell = BAR & STEM
        for guide in (
            [(232, 160)],  # a single guide point cannot establish a traversal
            [(180, 240), (300, 255)],  # same two sides as the bar
            [(232, 150), (232, 254)],  # ends in the crossing
            [(232, 150), (232, 250), (300, 250)],  # turns out of an adjacent side
        ):
            self.assertFalse(
                mesh._shared_crossing(cell, [BAR, STEM], [AXES[0], guide], mesh.Mode.STANDARD)
            )
        # A minor excursion beyond one flank still spans both ends of the bar.
        wave = [(100, 246), (223, 264), (290, 246)]
        self.assertTrue(
            mesh._shared_crossing(cell, [BAR, STEM], [wave, AXES[1]], mesh.Mode.STANDARD)
        )

    def test_merging_must_not_erase_the_weaker_stroke(self):
        # Both projections cover the majority. The narrower one covers only
        # 40/64 of the cell and loses it under normal face assignment.
        narrow = box(212, 10, 252, 490)
        cell = BAR & STEM
        self.assertFalse(mesh._shared_crossing(cell, [BAR, narrow], AXES, mesh.Mode.STANDARD))
        self.assertTrue(mesh._shared_crossing(cell, [BAR, narrow], AXES, mesh.Mode.SHARED_MASS))

    def test_trial_ownership_respects_component_boundaries(self):
        cell = BAR & STEM
        drawing = [BAR, STEM]
        owned = SimpleNamespace(ids=[0], region=BAR)
        split = [([0], BAR), ([1], STEM - BAR)]
        for options in (dict(regions=split), dict(anchored=owned)):
            with self.subTest(options=options):
                self.assertFalse(
                    mesh._shared_crossing(cell, drawing, AXES, mesh.Mode.STANDARD, **options)
                )
        self.assertTrue(
            mesh._shared_crossing(
                cell, drawing, AXES, mesh.Mode.STANDARD, regions=[([0, 1], BAR | STEM)]
            )
        )

    def test_two_adjacent_native_contacts_support_different_directions(self):
        a, b, c, _ = CORNERS
        edges = {pair: "junction" for pair in combinations(CORNERS, 2)}
        mesh._drop_crossing_diagonals(
            BAR | STEM, edges, [(a, b), (a, c)], {}, [BAR, STEM], AXES, mesh.Mode.STANDARD
        )
        self.assertEqual(len(edges), 4)
        self.assertNotIn(DIAGONAL, edges)

    def test_native_rails_can_carry_the_weaker_stroke_through_the_face_graph(self):
        a, b, c, d = CORNERS
        edges = {pair: "junction" for pair in combinations(CORNERS, 2)}
        contacts = [(a, b), (a, c), (b, d), (c, d)]
        # Initially only the bar wins the cell. The stem has a separate
        # island at each end, so its only in-ink bridge spans the whole cell.
        shapes = [BAR, box(212, 10, 252, 490)]
        mesh._drop_crossing_diagonals(
            BAR | STEM, edges, contacts, {}, shapes, AXES, mesh.Mode.STANDARD
        )
        self.assertNotIn(DIAGONAL, edges)
        faces, result = mesh._partition(BAR | STEM, edges, shapes, mesh.Mode.STANDARD, None, None)
        self.assertEqual(len(faces), 5)
        self.assertTrue(result[0].equals(BAR))
        self.assertTrue(result[1].equals(STEM))

    def test_four_continuations_allow_a_warped_guide_to_exit_near_a_corner(self):
        cell = BAR & STEM
        skew = [(232, 185), (232, 250), (276, 258), (286, 320)]
        guides = [AXES[0], skew]
        args = cell, [BAR, STEM], guides, mesh.Mode.STANDARD
        self.assertFalse(mesh._shared_crossing(*args))
        self.assertTrue(mesh._shared_crossing(*args, enclosed=True))
        self.assertTrue(
            mesh._shared_crossing(
                cell, [STEM, BAR], [skew[::-1], AXES[0]], mesh.Mode.STANDARD, enclosed=True
            )
        )
        for guide in (AXES[0], skew[:2], [(215, 240), (285, 260)]):
            self.assertFalse(
                mesh._shared_crossing(
                    cell, [BAR, STEM], [AXES[0], guide], mesh.Mode.STANDARD, enclosed=True
                )
            )

    def test_four_contacts_do_not_override_component_locks_or_make_a_taper_parallel(self):
        args = BAR & STEM, [BAR, STEM], AXES, mesh.Mode.STANDARD
        anchor = SimpleNamespace(ids=[0], region=BAR)
        self.assertFalse(mesh._shared_crossing(*args, anchored=anchor, enclosed=True))
        regions = [([0], BAR), ([1], STEM - BAR)]
        self.assertFalse(mesh._shared_crossing(*args, regions=regions, enclosed=True))
        tapered = Polygon([(200, 230), (205, 264), (260, 263), (265, 235)])
        shapes = [box(0, 200, 500, 280), box(214, 10, 250, 490)]
        self.assertFalse(
            mesh._shared_crossing(tapered, shapes, AXES, mesh.Mode.STANDARD, enclosed=True)
        )
