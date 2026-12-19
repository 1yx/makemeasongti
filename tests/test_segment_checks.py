import unittest
from types import SimpleNamespace

import numpy as np
from shapely.geometry import box

from engine.segment_checks import check, head_hint, head_patch, segments


class SegmentTests(unittest.TestCase):
    def test_scale_and_direction(self):
        for w in (24, 48, 72):
            p = box(0, 0, 400, w)
            line = [[0, w / 2], [400, w / 2]]
            for name, form in [
                ("横", "齐横"),
                ("撇", "长撇"),
                ("点", "常规点"),
                ("提", "常规提"),
            ]:

                def inspect(g, name=name, form=form, line=line):
                    return check([name], [[form]], [g], [line], [True])[1]

                self.assertFalse(inspect(p))
                self.assertTrue(inspect(p.difference(box(192, 0.6 * w, 208, 2 * w))))
                self.assertTrue(inspect(p.union(box(192, 0.6 * w, 208, 1.4 * w))))
                self.assertFalse(inspect(p.union(box(386, 0.6 * w, 405, 2 * w))))

    def test_bend_does_not_measure_hook(self):
        p = (
            box(0, 300, 320, 330)
            .union(box(260, 0, 320, 330))
            .union(box(215, 0, 290, 30))
        )
        guide = [[0, 315], [290, 315], [290, 15], [215, 15]]
        evidence, errors = check(["横折钩"], [["齐横直折"]], [p], [guide], [True])
        self.assertFalse(errors)
        self.assertEqual(evidence[0]["bend"], 90)
        self.assertEqual([m["width"] for m in evidence[0]["segments"]], [30, 60])
        self.assertEqual(segments("提", "点水提", guide), [])

    def test_contact_is_local(self):
        bar = box(0, 200, 400, 230)
        stem = box(175, 0, 225, 200)
        tip = stem.union(box(175, 180, 185, 205))
        for p, y, bad in [
            (stem, 200, False),
            (tip, 200, True),
            (box(175, 0, 225, 400), 400, False),
        ]:
            _, errors = check(
                ["竖", "横"],
                [["垂竖"], ["齐横"]],
                [p, bar],
                [[[200, y], [200, 0]], [[0, 215], [400, 215]]],
                [True, True],
            )
            self.assertEqual(bool(errors), bad)

    def test_hint_excludes_self_and_same_name(self):
        p = box(0, 0, 60, 300)
        m = [30, 300]
        img = head_patch(p, m)
        g = SimpleNamespace(
            head_patches=[
                ("甲", "竖折", 1, "弧", img),
                ("乙", "竖", 1, "弧", img),
                ("丙", "竖钩", 2, "无", img),
                ("丁", "竖提", 3, "无", img),
            ]
        )
        self.assertEqual(head_hint(g, "甲", "竖", p, [m])["serif"], "无")
        g.head_patches[-1] = ("丁", "竖提", 3, "直", img)
        self.assertIsNone(head_hint(g, "甲", "竖", p, [m]))

    def test_missing_guide_cannot_create_defect(self):
        for guide in (
            [],
            [[3, 4]],
            [[10, 10], [10, 10]],
            np.array([[10, 0], [10, 30]]),
        ):
            self.assertFalse(
                check(["竖"], [["垂竖"]], [box(50, 0, 100, 80)], [guide], [True])[1]
            )

    def test_bend_needs_both_ink_angle_and_peer_thickness(self):
        # Long horizontal arm keeps the descending leg out of its sampled band.
        from shapely.geometry import Polygon

        fold = box(-250, 300, 350, 330).union(
            Polygon([(270, 320), (342, 320), (162, 0), (90, 0)])
        )
        line = [[-250, 315], [300, 315], [300, 290], [140, 0]]
        for width, should_fail in [(70, False), (30, True)]:
            peer = box(500, 0, 500 + width, 300)
            ev, errors = check(
                ["横折", "竖"],
                [["横垂折"], ["垂竖"]],
                [fold, peer],
                [line, [[510, 290], [510, 0]]],
                [True, True],
            )
            self.assertGreater(ev[0]["bend"], 115)
            self.assertEqual(bool(errors), should_fail)
