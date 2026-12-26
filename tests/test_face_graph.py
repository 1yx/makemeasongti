import unittest

import numpy as np
from shapely.geometry import box
from shapely.ops import unary_union

from songti.cut.face_graph import FaceGraph


class FaceGraphTests(unittest.TestCase):
    def setUp(self):
        self.faces = [box(i * 10, 0, (i + 1) * 10, 20) for i in range(3)]

    def test_through_crossing_keeps_the_original_middle_owner(self):
        owners = np.array([[True, False], [False, True], [True, False]])
        graph = FaceGraph(self.faces, owners, owners.astype(float))
        horizontal, vertical = graph.assemble()
        self.assertTrue(horizontal.equals(unary_union(self.faces)))
        self.assertTrue(vertical.equals(self.faces[1]))

    def test_anchored_face_is_forbidden_even_with_two_matching_arms(self):
        owners = np.array([[True, False], [False, True], [True, False]])
        scores = owners.astype(float)
        scores[1, 0] = -1
        graph = FaceGraph(self.faces, owners, scores, anchored=True)
        first, other = graph.assemble()
        self.assertTrue(first.equals(self.faces[0].union(self.faces[2])))
        self.assertTrue(other.equals(self.faces[1]))

    def test_an_empty_stroke_does_not_claim_another_owner(self):
        owners = np.array([[True, False]] * 3)
        scores = np.ones(owners.shape)
        full, empty = FaceGraph(self.faces, owners, scores).assemble()
        self.assertTrue(full.equals(unary_union(self.faces)))
        self.assertTrue(empty.is_empty)

    def test_a_shared_point_is_not_a_bridge(self):
        faces = [box(0, 0, 10, 10), box(10, 10, 20, 20), box(20, 20, 30, 30)]
        owners = np.array([[True, False], [False, True], [True, False]])
        outer, center = FaceGraph(faces, owners, owners.astype(float)).assemble()
        self.assertEqual(len(outer.geoms), 2)
        self.assertTrue(center.equals(faces[1]))

    def test_expensive_bridge_moves_a_small_island_to_its_neighbor(self):
        faces = [box(0, 0, 20, 30), box(20, 0, 400, 30), box(400, 0, 402, 30)]
        owners = np.array([[True, False], [False, True], [True, False]])
        large, wide = FaceGraph(faces, owners, owners.astype(float)).assemble()
        self.assertTrue(large.equals(faces[0]))
        self.assertTrue(wide.equals(faces[1].union(faces[2])))
        self.assertTrue(large.union(wide).equals(unary_union(faces)))
