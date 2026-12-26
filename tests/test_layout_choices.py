import unittest
from unittest.mock import patch

from shapely.geometry import Polygon, box

from songti.cut import layout
from songti.cut.projection import ProjectionMode as Mode


def drawing(width=100, *, split=False, blank=False):
    first = box(0, 0, width, 20)
    second = box(0, 40, 100, 60) if split else box(40, -20, 60, 40)
    priors = [box(0, 0, 100, 20), second]
    return (
        [first, Polygon() if blank else second],
        priors,
        [],
        [{}, {}],
        {},
        [],
        first.union(second),
    )


class LayoutChoices(unittest.TestCase):
    def test_standard_fit_can_stop_the_layout_search(self):
        initial = drawing()
        with patch.object(layout, "attempt", return_value=initial) as attempt:
            result, pool = layout._initial("x")
            self.assertIs(result, initial)
            self.assertEqual(len(pool), 1)
            attempt.assert_called_once_with("x", Mode.STANDARD)

    def test_a_failing_mode_does_not_discard_prior_candidates(self):
        initial, expanded = drawing(40), drawing(60)
        with patch.object(layout, "attempt", side_effect=[initial, expanded, ValueError()]):
            result, pool = layout._initial("x")
        self.assertIs(result, expanded)
        self.assertEqual(len(pool), 2)

    def test_preserve_the_first_connected_partition_that_fits_both_strokes(self):
        initial, alternate = drawing(30, split=True), drawing(80, split=True)
        with patch.object(layout, "attempt", return_value=alternate) as attempt:
            self.assertIs(layout._fit_components("x", initial), alternate)
            attempt.assert_called_once_with("x", Mode.PARTITION)
        self.assertEqual(alternate[3][0]["alignment"], "connected-components")

    def test_an_empty_slot_cannot_improve_the_fit(self):
        initial, alternate = drawing(30, split=True), drawing(blank=True)
        with patch.object(layout, "attempt", return_value=alternate) as attempt:
            self.assertIs(layout._fit_components("x", initial), initial)
            self.assertEqual(attempt.call_count, 2)
        self.assertNotIn("alignment", alternate[3][0])
