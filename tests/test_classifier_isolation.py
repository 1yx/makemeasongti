import unittest

from shapely.geometry import box

from songti.cut.features.outline_gate import OutlineGate


class ClassifierIsolation(unittest.TestCase):
    def test_rounded_empty_trial_does_not_break_next_cut(self):
        gate = OutlineGate.__new__(OutlineGate)
        gate.worker = None
        self.addCleanup(gate.close)
        # A thin polygon can collapse when the SVG is rounded to two decimals.
        with self.assertRaisesRegex(ValueError, "empty path"):
            gate.classify([["横"]], [box(10, 20, 210, 20.001)])
        worker = gate.worker
        vectors, _ = gate.classify([["横"]], [box(10, 20, 210, 50)])
        self.assertIs(worker, gate.worker)
        self.assertEqual(vectors[0][0], "齐横")
