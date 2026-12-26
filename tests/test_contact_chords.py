"""Regression cases for non-crossing ink near a native contact chord."""

import unittest

import numpy as np
from shapely.affinity import affine_transform
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union

from songti.cut.assignment_quality import contact_chord, resolve_contacts, short_contact


class ContactChords(unittest.TestCase):
    def test_oblique_contact_continues_one_edge(self):
        # Exposed rays on each side of the contact in 喃. Reverse the chord
        # and vary the orientation without using any stroke metadata.
        a, b = np.array([[355.328, 717.824], [357.376, 710.656]])
        rays = (
            np.array(
                [
                    [[281.6, 776.192], [354.304, 722.944]],
                    [[362.496, 694.272], [356.93955556, 710.31288889]],
                ]
            )
            - np.array([a, b])[:, None]
        )
        rays /= np.linalg.norm(rays, axis=2, keepdims=True)
        for transform in (np.eye(2), np.array([[0, 1], [1, 0]])):
            p, q = np.array([a, b]) @ transform
            tangents = {tuple(p): rays[0] @ transform, tuple(q): rays[1] @ transform}
            self.assertTrue(contact_chord(p, q, tangents))
            self.assertTrue(contact_chord(q, p, tangents))
            tangents[tuple(q)][1] *= -1
            self.assertFalse(contact_chord(p, q, tangents))
            tangents[tuple(q)] = np.array([[1.0, 1.0], [-1.0, 1.0]]) / np.sqrt(2)
            self.assertFalse(contact_chord(p, q, tangents))

    def test_short_bridge_between_distinct_banks(self):
        # The projected tip stops short, as on 輸. The chord still lies
        # wholly in the native ink between the two exposed corners.
        stem = box(0, -80, 50, 80)
        tip = Polygon([(-90, 28), (0, 2.048), (0, 0), (-90, -20)])
        chord = LineString([(0, 0), (0, 2.048)])
        prior = tip.intersection(box(-100, -50, -8, 50))
        for matrix in ([1, 0, 0, 1, 0, 0], [0, 1, -1, 0, 330, 480]):
            a, b, guide, cut = [affine_transform(g, matrix) for g in (stem, tip, prior, chord)]
            self.assertTrue(short_contact(a | b, cut, [guide, a]))
            self.assertFalse(short_contact(a, cut, [guide, a]))
            self.assertFalse(short_contact(a | b, cut, [a | b, a]))
            self.assertFalse(short_contact(a | b, cut, [a, a, guide]))
        self.assertFalse(short_contact((stem | tip) - box(-1, 1, 1, 1.5), chord, [prior, stem]))

    def test_terminal_tab_and_complementary_notch(self):
        a, b = (355.328, 717.824), (357.376, 710.656)
        tab = Polygon([a, b, (342.8529, 710.069208)])
        left = Polygon([(280, 776), a, b, (317.44, 694.272), (280, 694)])
        right = Polygon(
            [a, (354.304, 722.944), (610, 722.944), (610, 694.272), (362.496, 694.272), b]
        )
        for host in (left, left - tab):
            for flip in (False, True):
                pair = [host, right | tab]
                if flip:
                    pair.reverse()
                ink = unary_union(pair)
                resolve_contacts(pair, [(a, b)])
                self.assertTrue(pair[int(flip)].equals(left))
                self.assertTrue(pair[int(not flip)].equals(right))
                self.assertTrue(unary_union(pair).equals(ink))
                self.assertEqual((pair[0] & pair[1]).area, 0)

    def test_crossing_versus_contact(self):
        bar = box(-200, 0, 200, 30)
        chord = [((-10, 0), (10, 0))]
        stem = box(-10, -420, 10, 12)
        for extra in (0.05, 50):
            through = box(-10, -420, 10, 30 + extra)
            pair = [bar, through]
            resolve_contacts(pair, chord)
            self.assertTrue(pair[1].equals(through))
            self.assertEqual((pair[0] & pair[1]).area, 600)
        pair = [bar, stem]
        resolve_contacts(pair, chord, locked=[0])
        self.assertTrue(pair[1].equals(stem))
        resolve_contacts(pair, chord)
        self.assertTrue(pair[1].equals(stem - bar))
        self.assertTrue(pair[0].equals(bar))

    def test_third_stroke_inside_the_tab_is_not_reassigned(self):
        parts = [box(-200, 0, 200, 30), box(-10, -420, 10, 12), box(-8, 5, 8, 80)]
        before = parts.copy()
        resolve_contacts(parts, [((-10, 0), (10, 0))])
        self.assertEqual(parts, before)
