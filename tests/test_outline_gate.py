import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from generate import generate

sys.path.insert(0, str(Path("engine").resolve()))
from engine.contour_model import register, fit, score
from shapely.geometry import Polygon, box
from outline_gate import OutlineGate
from outlines import parse, shape


class OutlineTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.old, self.good = [
            shape(
                parse(
                    json.loads(
                        Path(f"data/candidates/{folder}/glyphs/扣.json").read_text()
                    )["strokes"][3]
                )
            )
            for folder in ("gsc1", "gsc1_quad3500")
        ]
        file = self.base / "bank.npz"
        self.vec = ["垂竖", "直", "有", "无", "无"]
        meta = dict(
            version=14,
            edges=[{} for _ in range(5)],
            excluded="",
            classes={},
            roles={},
            vectors={},
            labels=[[k, "竖", self.vec, 1] for k in "扣甲乙丙丁"],
        )
        meta["records"] = [
            [p.tolist(), w]
            for p, w in (register(g, self.vec[0]) for g in [self.old] + [self.good] * 4)
        ]
        np.savez(file, meta=json.dumps(meta))
        self.gate = OutlineGate(file, "", meta["classes"])
        self.addCleanup(self.gate.close)

    def test_missing_evidence_is_not_a_subclass(self):
        for name in ("提", "横折", "横撇", "竖折", "竖折折钩", "竖提"):
            with self.subTest(name=name):
                p = box(10, 10, 30, 200) if name == "提" else box(10, 10, 200, 13)
                row, = self.gate.check("测", [[name]], [p], [], [[[10, 10], [30, 13]]])
                self.assertIsNone(row["subclass"])
                self.assertEqual(row["reason"], "轮廓分类证据不足")
                self.assertIsNone(row.get("features"))

    def test_variable_stem_requires_a_complete_width_transition(self):
        vec = ["变宽垂竖", *self.vec[1:]]
        stem = box(200, 0, 260, 230).union(box(198, 230, 262, 500))
        bar = box(0, 200, 500, 230)
        def check(p, neighbors):
            return self.gate.compare("扣", "竖", vec, p, [], neighbors)
        for neighbors in ([], [bar]):
            self.assertEqual(check(stem, neighbors)["reason"], "变宽竖交叉区不连续")
        fixed = stem.union(Polygon([(198,230), (262,230), (260,200), (200,200)]))
        result = check(fixed, [bar])
        self.assertEqual(result["body_class"], self.vec)
        self.assertEqual(result["features"], vec)
        self.assertEqual(result["width_transitions"][0]["lower"], 60)

    def test_reclip_complete_references_without_polluting_exact_votes(self):
        self.gate.originals = {
            str(j): ["M 0 0 L 64 0 L 64 500 L 0 500 Z", [[32, 500], [32, 0]]]
            for j in range(5)
        }
        v = [*self.vec[:3], "有", "有"]
        ids = self.gate.reference_ids("扣", "竖", v)
        self.assertEqual([self.gate.labels[j][0] for j in ids], list("甲乙丙丁"))
        self.assertFalse(self.gate.independent("扣", "竖", v))
        self.assertFalse(self.gate.reference_ids("扣", "竖", ["斜竖", *v[1:]]))
        self.assertFalse(self.gate.reference_ids("扣", "竖", ["垂竖", "弧", *v[2:]]))
        self.assertEqual(ids, self.gate.reference_ids("扣", "竖", v))

    def test_frame_head_is_local_and_self_cannot_vote(self):
        def inspect(g):
            return self.gate.compare("扣", "竖", self.vec, g, [])

        bad = inspect(self.old)
        self.assertEqual(bad["references"], [[k, 1] for k in "甲乙丙丁"])
        self.assertEqual(bad["reason"], "局部差异")
        self.assertFalse(inspect(self.good)["reason"])

    def test_single_matching_reference_does_not_erase_majority_difference(self):
        row = self.gate.compare("戊", "竖", self.vec, self.old, [])
        self.assertEqual(row["samples"], 5)
        self.assertGreater(row["local"], 0.1)

    def test_no_cross_class_or_self_fallback(self):
        key = "竖", tuple(self.vec)
        self.gate.members[key] = [0, 1]
        self.assertEqual(
            self.gate.compare("扣", *key, self.old, [])["reason"], "仅有一笔独立样本"
        )
        self.assertEqual(
            self.gate.compare("扣", "竖", ["倾竖", *self.vec[1:]], self.old, [])[
                "reason"
            ],
            "缺少同类样本",
        )

    def test_invisible_serif_keeps_independent_models(self):
        vec = ["垂竖", "直", "无", "有", "无"]
        candidates = [
            ["垂竖", "弧", "无", "有", "无"],
            ["倾竖", "直", "无", "有", "无"],
            ["垂竖", "直", "有", "有", "无"],
            ["垂竖", "直", "无", "无", "无"],
        ]
        for v in candidates:
            self.gate.members["竖", tuple(v)] = [0, 1, 2]

        def check(k, n, v, g, l):
            return dict(
                features=v,
                samples=len(self.gate.independent(k, n, v)),
                reason="" if v == candidates[0] else "缺少同类样本",
            )

        with patch.object(self.gate, "compare", side_effect=check):
            r = self.gate.compare_candidates("扣", "竖", vec, self.good, [])
            locked = self.gate.compare_candidates(
                "扣", "竖", vec, self.good, [], flat=(True, False)
            )
        self.assertEqual(locked["features"], vec)
        self.assertEqual(locked["reason"], "缺少同类样本")
        self.assertEqual(r["unobservable"], ["头部衬线"])
        self.assertEqual(r["features"], candidates[0])
        self.assertEqual([x["samples"] for x in r["candidates"]], [0, 2])
        self.assertEqual(r["inferred"], vec)

    def test_attached_bar_cannot_hide_behind_covered_fold_tail(self):
        p = (
            box(0, 400, 500, 430)
            .union(box(430, 0, 500, 430))
            .union(box(230, 0, 580, 30))
        )
        r = self.gate.compare("测", "横折", ["横倾折", "无", "无", "无", "有"], p, [])
        self.assertEqual(r["reason"], "横折末端异常展宽")

    def test_rejected_stroke_stops_the_entire_character(self):
        calls = []

        def fake(cmd, **kwargs):
            if "engine/split.py" in cmd:
                for k in "扣严":
                    (self.base / f"detail/{k}.json").write_text(
                        json.dumps(dict(outline_gate=dict(passed=k == "严")))
                    )
                    (self.base / f"glyphs/{k}.json").write_text("{}")
            elif any(
                "engine/" + f in cmd for f in ("finalize.mjs", "verify.mjs", "audit.py")
            ):
                calls.append(cmd[-1])
                if "engine/verify.mjs" in cmd:
                    for k in cmd[-1]:
                        (self.base / f"detail/{k}-qa.json").write_text("{}")

        with patch("generate.subprocess.run", side_effect=fake), patch("engine.quad_audit.audit_batch"):
            generate("扣严", self.base, 1, "")
        self.assertEqual(calls, ["严"] * 3)


class FoldTests(unittest.TestCase):
    def fold(self, x, y, w=67, h=30):
        return Polygon(
            [
                (-x, 0),
                (0, 0),
                (0, -y),
                (w, -y),
                (w, -12),
                (w + 40, 8),
                (24, 74),
                (-11, h),
                (-x, h),
            ]
        )

    def setUp(self):
        self.form = "横垂折"
        self.model = fit(
            [
                register(self.fold(x, y), self.form)
                for x, y in [(150, 780), (600, 280), (310, 460), (500, 720), (420, 550)]
            ],
            self.form,
        )

    def check(self, poly):
        return score(self.model, register(poly, self.form), self.form)["reason"]

    def test_independent_span_and_start_vertex(self):
        p = self.fold(96, 800)
        self.assertFalse(self.check(p))
        self.assertFalse(
            self.check(
                Polygon(np.roll(np.asarray(p.exterior.coords)[:-1][::-1], 4, axis=0))
            )
        )
        np.testing.assert_allclose(self.model[2], [30, 67])

    def test_width_spike_and_lost_corner(self):
        p = self.fold(350, 630)
        self.assertEqual(self.check(self.fold(350, 630, h=50)), "笔身粗细异常")
        self.assertTrue(self.check(p.union(box(65, -320, 112, -284))))
        self.assertTrue(self.check(p.difference(box(-20, 31, 130, 88))))
        self.assertTrue(self.check(p.difference(box(-10, -425, 34, -380))))


class ShaftTests(unittest.TestCase):
    def test_thin_excursion_cannot_hide_in_the_arc_average(self):
        form = "齐横"
        model = fit([register(box(0, 0, x, 30), form) for x in (430, 630, 830)], form)
        plain = box(0, 0, 900, 30)
        spike = plain.union(Polygon([(460, 0), (466, 0), (463, -18)]))
        self.assertFalse(score(model, register(plain, form), form)["reason"])
        self.assertEqual(
            score(model, register(spike, form), form)["reason"], "局部差异"
        )
