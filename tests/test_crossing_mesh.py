"""Crossing geometry from simple strokes, without a font or a donor library."""

from itertools import combinations
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import numpy as np
from shapely.affinity import affine_transform
from shapely.geometry import Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from songti.cut import mesh
from songti.cut.projection import Projection


def cut(parts, char="甲", *, seams=()):
    ink = unary_union(parts)
    loops = []
    for poly in getattr(ink, "geoms", [ink]):
        points = np.array(orient(poly, -1).exterior.coords)[:-1]
        loops.append((points, poly, (), points))
    native = SimpleNamespace(
        shape=ink, loops=loops, nodes=np.vstack([row[0] for row in loops]), mask=None
    )
    projected = Projection([], [], [], [np.array(s) for s in seams], {})
    guides = [np.array(p.exterior.coords) for p in parts]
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


class CrossingMesh(TestCase):
    def test_whole_crossing_goes_to_both_strokes(self):
        for char, transform, extra in (
            ("甲", [1, 0, 0, 1, 0, 0], []),
            ("乙", [1, 0.25, 0, 1, 0, 0], [box(560, 520, 590, 580)]),
        ):
            parts = [affine_transform(g, transform) for g in [BAR, STEM]] + extra
            for _ in range(2):
                result, _, _, _, edges, faces, _ = cut(parts, char)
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
            ink, edges, [(a, b), (b, d), (c, d)], tangents, [BAR, STEM, sweep]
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
        aligned = [((200, 230), (264, 230)), ((200, 262), (264, 262))]
        anchor = {((220, 230), (220, 262)): "native-contact"}
        for seams, extra, shapes, ink in (
            (aligned + [DIAGONAL], {}, [BAR, STEM], BAR | STEM),
            (aligned, anchor, [BAR, STEM], BAR | STEM),
            (aligned, {}, [BAR], BAR | STEM),
            (aligned, {}, [BAR, STEM, BAR], BAR | STEM),
            (aligned, {}, [BAR, STEM], (BAR | STEM) - box(210, 238, 215, 248)),
        ):
            edges = {pair: "junction" for pair in combinations(CORNERS, 2)}
            edges.update(extra)
            original = edges.copy()
            mesh._drop_crossing_diagonals(ink, edges, seams, {}, shapes)
            self.assertEqual(edges, original)
