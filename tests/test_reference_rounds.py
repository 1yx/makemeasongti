import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from contextlib import nullcontext

import numpy as np

import reference_rounds as rounds
from engine.admission import digest, read
from engine.outline_gate import OutlineGate
from engine.reference_pool import expand, inspect_candidate, load_candidate
from engine.rejected_layout import decision


def empty_bank():
    return dict(version=14, labels=[], records=[], originals={}, profiles=[], edges=[],
                classes={}, roles={}, vectors={}, excluded="")


def fixture(folder, k, y=10, width=30, reason="缺少同类样本"):
    for name in ("detail", "glyphs"):
        (folder / name).mkdir(exist_ok=True, parents=True)
    glyph = dict(char=k, strokes=[
        f"M 0 {y} L 200 {y} L 200 {y+width} L 0 {y+width} Z"
    ], medians=[[[0, y+width/2], [200, y+width/2]]])
    path = folder / f"glyphs/{k}.json"
    rounds.save(path, glyph)
    row = dict(stroke=1, name="横", reason="", references=[],
               features=["齐横", "无", "无", "无", "无"])
    cut = dict(matches=[], names=["横"], outline_gate=dict(passed=True, checks=[row]))
    qa = dict(
        ownership_checks=[],
        verdict=dict(glyph_sha256=digest(path.read_bytes()), blocking=[],
                     verdict="needs_review" if reason else "machine_pass",
                     suspect_strokes=[1] if reason else [],
                     reasons=["stroke_shape"] if reason else [],
                     stroke_checks=[dict(stroke=1, detail=reason)] if reason else []),
        shape_checks=[dict(row, reason=reason, suspect=bool(reason), detached=False)],
        quad_checks=dict(issues=[], measurements=dict(strokes=1, ref_count=1,
                         shape={"iou": 1}, pairs=[dict(stroke=1, ref=1)])))
    rounds.save(folder / f"detail/{k}.json", cut)
    rounds.save(folder / f"detail/{k}-qa.json", qa)
    return cut, glyph, qa


class ReferenceRounds(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name) / "source"
        self.out = Path(temp.name) / "result"

    def test_screening_and_version_checks(self):
        cut, g, q = fixture(self.base, "甲")
        def slots():
            return inspect_candidate("甲", cut, g, q, None)[1]
        self.assertTrue(slots())
        self.assertFalse(inspect_candidate("甲", cut, g, q, {"v": None})[1])
        self.assertFalse(inspect_candidate("甲", cut, g, q, {"v": decision(g["strokes"], [1])})[1])
        q["quad_checks"]["issues"].append({"axis": "direction"})
        self.assertFalse(slots())
        q["quad_checks"]["issues"].clear()
        q["ownership_checks"].append({})
        self.assertFalse(slots())
        q["ownership_checks"].clear()
        row = cut["outline_gate"]["checks"][0]
        row["candidates"] = [dict(features=["斜横", "无", "无", "无", "无"], reason="")]
        self.assertFalse(slots())
        del row["candidates"]
        q["shape_checks"][0]["reason"] = "覆盖接缝毛刺"
        self.assertFalse(slots())
        (self.base / "glyphs/甲.json").write_text("{}")
        with self.assertRaises(ValueError):
            load_candidate(self.base, "甲")

    def test_bootstrap_consensus_limit_and_self_exclusion(self):
        bank = empty_bank()
        latest = {}
        for i, k in enumerate("甲乙丙丁戊己"):
            fixture(self.base, k, 20*i)
            latest[k] = (self.base, 0)
            if i == 1:
                self.assertFalse(expand(bank, latest, {}, 1)["added"])
        report = expand(bank, latest, {}, 1)
        self.assertEqual(len(report["added"]), 5)
        self.assertEqual(bank["classes"], {})
        self.assertFalse(expand(bank, latest, {}, 2)["added"])
        file = self.base / "test.npz"
        np.savez(file, meta=json.dumps(bank))
        gate = OutlineGate(file, "")
        for k, name, vec, slot in bank["labels"]:
            ids = gate.reference_ids(k, name, vec)
            self.assertEqual(len(ids), 4)
            self.assertNotIn(k, [gate.labels[i][0] for i in ids])

    def test_disagreement_is_not_a_vote(self):
        for k in "甲乙丙":
            fixture(self.base, k, width=95 if k=="丙" else 30)
        latest = {k: (self.base, 0) for k in "甲乙丙"}
        self.assertFalse(expand(empty_bank(), latest, {}, 1)["added"])

    def test_iteration_resume_and_changed_input(self):
        chars = "甲乙丙丁戊己庚"
        for k in chars:
            fixture(self.base, k, reason="" if k == "庚" else "局部差异" if k in "丁戊己" else "缺少同类样本")
        calls = []
        def baseline(out, keys):
            (out / "stroke-bank.npz").touch()
            return empty_bank()
        def rerun(batch, target, workers, excluded, *, frozen, strict):
            calls.append(batch)
            self.assertTrue(strict)
            self.assertEqual(len(rounds.read_bank(frozen/"outline-bank.npz")["labels"]), 4 if len(calls) <= 2 else 5)
            for k in batch:
                fixture(target, k, reason="" if k not in "甲丁" or (k == "丁" and len(calls) > 2) else "仅有一笔独立样本")
        with (patch.object(rounds, "runtime", return_value=nullcontext()),
              patch.object(rounds, "policy", return_value={}),
              patch.object(rounds, "build_base", side_effect=baseline),
              patch.object(rounds, "generate", side_effect=rerun)):
            preview = rounds.run(self.base, self.out, chars, size=3, max_rounds=0)
            self.assertEqual(preview["added"], 4)
            self.assertFalse(calls)
            report = rounds.run(self.base, self.out, chars, size=3)
            self.assertEqual(calls, ["甲乙丙", "丁戊己", "甲丁"])
            self.assertEqual(report["status"], "无新增样本")
            self.assertEqual(report["pending"], 1)
            self.assertEqual(read(self.out / "results.json")["庚"]["round"], 0)
            self.assertEqual(report, rounds.run(self.base, self.out, chars, size=3))
            self.assertEqual(len(calls), 3)
            fixture(self.base, "庚", width=42)
            with self.assertRaises(ValueError):
                rounds.run(self.base, self.out, chars, size=3)

    def test_incomplete_source_cannot_start(self):
        fixture(self.base, "甲")
        (self.base / "detail/甲-qa.json").unlink()
        with self.assertRaises(ValueError):
            rounds.run(self.base, self.out, "甲")
        self.assertFalse(self.out.exists())

    def test_dual_donor_requires_pass_and_respects_veto_and_seed(self):
        import dual_rounds as dual
        cut, glyph, qa = fixture(self.base, "甲", reason="")
        h = qa["verdict"]["glyph_sha256"]
        self.out.mkdir()
        def select(seeds=None, veto=None):
            return dual.collect({"甲": (self.base, 0)}, {"甲": "通过"}, seeds or {},
                                {}, veto or {}, {}, self.out, 1)
        self.assertFalse(select(seeds={"甲": h}))
        self.assertFalse(select(veto={"甲": {h: "human"}}))
        self.assertEqual(select()["甲"]["sha256"], h)
        qa["quad_checks"]["issues"].append({"axis": "direction"})
        rounds.save(self.base / "detail/甲-qa.json", qa)
        with self.assertRaises(ValueError):
            select()
        rounds.save(self.out / "summary.json", dict(status="重跑中"))
        with self.assertRaises(ValueError):
            dual.checkpoint(self.out, {})

    def test_dual_frozen_previous_passes_and_resume(self):
        import dual_rounds as dual
        src = self.base
        chars = "甲乙丙"
        for k in chars:
            fixture(src, k, reason="" if k=="甲" else "局部差异")
        frozen = src / "round01"
        frozen.mkdir()
        shape = src / "stroke-bank.npz"
        shape.touch()
        rounds.save(src / "banks.json", {shape.name: digest(b"")})
        bank = frozen / "outline-bank.npz"
        np.savez(bank, meta=json.dumps(empty_bank()))
        states = {"甲":"通过", "乙":"验收待复核", "丙":"验收待复核"}
        rounds.save(frozen / "selection.json", dict(states=states, added=[],
                    counts={}, bank_sha256=digest(bank.read_bytes())))
        rounds.save(src / "summary.json", dict(status="无新增样本", round=1))
        rounds.save(src / "results.json", {k:dict(folder=str(src), state=v, round=0)
                                            for k,v in states.items()})
        pol = dict(seeds={})
        rounds.save(src / "plan.json", dict(source=str(src), chars=chars, policy=pol,
                    inputs={k:rounds.stamp(src,k) for k in chars}))
        calls=[]
        def simulate(keys, target, workers, excluded, *, previous, pool, strict):
            self.assertTrue(strict)
            self.assertTrue((previous / "outline-bank.npz").exists())
            donors = read(pool)
            self.assertFalse(set(keys).intersection(donors))
            calls.append((keys,sorted(donors)))
            for k in keys:
                fixture(target, k, reason="" if k=="乙" else "局部差异")
        with (patch.object(dual, "runtime", return_value=nullcontext()),
              patch.object(dual, "policy", return_value=pol),
              patch.object(dual, "policies", return_value={}),
              patch.object(dual, "vetoes", return_value={}),
              patch.object(dual, "index_donors"),
              patch.object(dual, "generate", side_effect=simulate)):
            self.assertEqual(dual.run(src, self.out, size=1, limit=0)["new_templates"], 1)
            self.assertFalse(calls)
            result=dual.run(src, self.out, size=1)
            self.assertEqual(result["pending"],1)
            self.assertEqual(result["recursive_templates"],2)
            self.assertEqual(result,dual.run(src,self.out,size=1))
            self.assertEqual(calls,[("乙",["甲"]),("丙",["甲"]),("丙",["乙","甲"])])

            continued = self.out.parent / "continued"
            result = dual.run(self.out, continued, size=1, limit=1)
            self.assertEqual(result["pending"], 1)
            self.assertEqual(result["recursive_templates"], 2)
            self.assertEqual(calls[3:], [("丙", ["乙","甲"])])
            self.assertEqual(result, dual.run(self.out, continued, size=1, limit=1))
            self.assertEqual(len(calls), 4)
            (src / "results.json").write_text("{}")
            with self.assertRaisesRegex(ValueError, "前轮计划或结果变化"):
                dual.run(self.out, continued, size=1, limit=1)

    def test_curve_restoration_needs_explicit_revision(self):
        import dual_rounds as dual
        modules = sorted((dual.root / "engine").glob("*.py"))
        modules += sorted((dual.root / "engine").glob("*.mjs"))
        old = dict(rules="r", seeds={}, inputs=["old"] * (4 + len(modules)))
        for module in ("finalize.mjs", "restore.mjs"):
            inputs = old["inputs"].copy()
            inputs[4 + modules.index(dual.root / "engine" / module)] = "updated"
            new = dict(old, inputs=inputs)
            with self.assertRaisesRegex(ValueError, "引擎或数据变化"):
                dual.check_refresh(old, new)
            self.assertEqual(dual.check_refresh(old, new, revised=True), [])

    def test_template_refresh_preserves_source_evidence(self):
        import dual_rounds as dual
        old = dict(rules="r", seeds={"乙":"old"}, inputs=["a"])
        new = dict(old, seeds={"乙":"new", "丙":"v"})
        self.assertEqual(set(dual.check_refresh(old, new)), set("乙丙"))
        for change in [dict(inputs=["changed"]), dict(seeds={}), dict(rules="r2")]:
            with self.assertRaises(ValueError):
                dual.check_refresh(old, new | change)
        cut, _, _ = fixture(self.base, "甲", reason="")
        cut["matches"] = [dict(char="乙", approval=dict(sha256="old"))]
        rounds.save(self.base / "detail/甲.json", cut)
        self.out.mkdir()
        def collect(origin):
            return dual.collect({"甲":(self.base, origin)}, {"甲":"通过"},
                                new["seeds"], {}, {}, {}, self.out, 3, prior=(2,old["seeds"]))
        self.assertIn("甲", collect(1))
        with self.assertRaises(ValueError):
            collect(2)


class IncrementalAdmission(TestCase):
    def setUp(self):
        import incremental as inc

        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name).resolve()
        self.old = base / "original"
        self.candidates = base / "candidates"
        self.out = base / "v1"
        self.inc = inc
        for k in "甲乙丙":
            fixture(self.candidates, k, reason="局部差异" if k == "丙" else "")
            rounds.save(self.candidates / f"detail/{k}-check.json", {})

    def test_stage_requires_complete_independent_pass(self):
        states = dict.fromkeys("甲乙丙", "验收待复核")
        states["乙"] = "通过"
        admitted = self.inc.stage(self.candidates, self.out, "", states, {}, {})
        self.assertEqual(set(admitted), {"甲"})
        self.assertFalse((self.out / "detail/甲-qa.json").exists())
        with self.assertRaises(ValueError):
            self.inc.stage(self.candidates, self.old, "丙", states, {}, {})
        qa = read(self.candidates / "detail/甲-qa.json")
        qa["quad_checks"]["issues"] = ["conflict"]
        rounds.save(self.candidates / "detail/甲-qa.json", qa)
        self.assertFalse(self.inc.ready(self.candidates, "甲", {}, {}))

    def test_delta_retains_unrelated_reserve_and_blocks_stale_votes(self):
        bank = empty_bank()
        hook = ["戊", 2, [], "path", "digest"]
        bank.update(version=15, human_hooks=[], recursive_hooks=[hook])
        delta = {"甲": (self.candidates, 1)}
        self.inc.extend_references(bank, delta, {}, 2)
        self.assertEqual(bank["recursive_hooks"], [hook])
        bank["promotions"] = [dict(char="甲", glyph_sha256="old")]
        with self.assertRaisesRegex(ValueError, "旧版本"):
            self.inc.extend_references(bank, delta, {}, 2)

    def test_increment_is_a_pinned_continuation_not_a_new_round(self):
        import dual_rounds as dual

        source, out = self.old, self.out
        batch = source / "round01/batch0001"
        stage = source / "round02"
        stage.mkdir(parents=True)
        states = dict.fromkeys("甲乙丙", "验收待复核")
        for k in states:
            fixture(batch, k)
        rounds.save(batch / "done.json", {k: rounds.stamp(batch, k) for k in states})
        for folder in [stage, batch.parent]:
            np.savez(folder / "outline-bank.npz", meta=json.dumps(empty_bank()))
            rounds.save(folder / "selection.json",
                        dict(states=states, added=[], bank_sha256=digest((folder / "outline-bank.npz").read_bytes())))
            rounds.save(folder / "pool.json", {})
            rounds.save(folder / "quad-veto.json", {})
        pol = dict(seeds={"乙": "primary"})
        rounds.save(source / "plan.json", dict(chars="甲乙丙", source=str(source),
                    policy=pol, source_evidence=self.inc.evidence(pol["seeds"])))
        rounds.save(source / "results.json", {k: dict(round=1, state=v, folder=str(batch))
                                              for k, v in states.items()})
        rounds.save(source / "summary.json", dict(round=2, status="达到轮次上限"))
        before = (source / "results.json").read_bytes()

        def replay(dest, chars, *_):
            for k in chars:
                fixture(dest, k, reason="")

        with (patch.object(self.inc, "runtime", return_value=nullcontext()),
              patch.object(self.inc, "policy", return_value=pol),
              patch.object(self.inc, "policies", return_value={}),
              patch.object(self.inc, "vetoes", return_value={}),
              patch.object(self.inc, "index_donors"),
              patch.object(self.inc, "recheck", side_effect=replay)):
            report = self.inc.publish(source, self.candidates, out)
            self.assertEqual(report["pending"], 1)
            self.assertEqual(report["new_templates"], 1)
            self.assertEqual((source / "results.json").read_bytes(), before)
            self.assertEqual(set(read(out / "round02/pool.json")), {"甲"})
            with self.assertRaises(ValueError):
                self.inc.publish(out, self.candidates, out.parent / "v2")

        link = out.parent / "current"
        self.inc.activate(out, link)
        self.assertEqual(link.resolve(), out)
        initial, chain = dual.lineage(out, read(out / "plan.json"))
        latest, _, _, start = dual.checkpoint(out, initial, chain)
        self.assertEqual(start, 2)
        self.assertEqual(latest["丙"], (batch, 1))
        self.assertEqual(latest["甲"], (out / "round01/increment", 1))
        (latest["甲"][0] / "glyphs/甲.json").write_text("{}")
        with self.assertRaisesRegex(ValueError, "产物变化"):
            dual.checkpoint(out, initial, chain)
