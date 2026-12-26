"""Publication, replacement lineage and independent reserve admission."""

from contextlib import ExitStack, nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import dual_rounds as dual
import incremental
from admission_bank import freeze, reserve
from admit import admit
from engine.admission import digest, read
from engine.outline_bank import append_sample
from reference_rounds import save, stamp
from tests.test_reference_rounds import empty_bank, fixture


class DualRelease(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.src = self.root / "previous"
        self.current = self.root / "current"
        self.current.symlink_to(self.src)
        batch = self.src / "round01/batch"
        batch.mkdir(parents=True)
        states = {"甲": "验收待复核", "乙": "验收待复核"}
        self.inputs = []
        for k in states:
            fixture(batch, k)
            folder = self.root / k
            folder.mkdir()
            self.inputs.append(folder)
            fixture(folder, k, reason="")
            save(folder / f"detail/{k}-check.json", {})
        save(batch / "done.json", {k: stamp(batch, k) for k in states})
        (self.src / "stroke-bank.npz").touch()
        save(self.src / "banks.json", {"stroke-bank.npz": digest(b"")})
        for n in (1, 2):
            folder = self.src / f"round{n:02d}"
            h = freeze(empty_bank(), folder)
            save(
                folder / "selection.json",
                {"states": states, "added": [], "bank_sha256": h},
            )
            save(folder / "pool.json", {})
            save(folder / "quad-veto.json", {})
        self.pol = {"seeds": {}}
        save(self.src / "summary.json", {"status": "达到轮次上限", "round": 2})
        save(
            self.src / "plan.json",
            {
                "policy": self.pol,
                "chars": "甲乙",
                "source": str(self.src),
                "source_evidence": incremental.evidence({}),
            },
        )
        save(
            self.src / "results.json",
            {
                k: {"state": s, "folder": str(batch), "round": 1}
                for k, s in states.items()
            },
        )
        stack = ExitStack()
        self.addCleanup(stack.close)
        for mod in (incremental, dual):
            for name, val in (
                ("policy", self.pol),
                ("policies", {}),
                ("vetoes", {}),
                ("runtime", nullcontext()),
            ):
                stack.enter_context(patch.object(mod, name, return_value=val))
            stack.enter_context(patch.object(mod, "index_donors"))

        def verify(dest, chars, *_):
            for k in chars:
                source = self.root / k
                save(dest / f"detail/{k}-qa.json", read(source / f"detail/{k}-qa.json"))

        stack.enter_context(patch.object(incremental, "recheck", side_effect=verify))

    def test_explicit_replacement_is_versioned_and_reusable(self):
        first = admit(self.inputs, current=self.current)
        self.assertEqual(first["new_templates"], 2)
        initial = Path(first["current"])
        old = read(initial / "round02/pool.json")
        with self.assertRaisesRegex(ValueError, "已入库"):
            admit(self.inputs, "甲", replace=True, current=self.current)
        for y in (20, 40):
            cut, _, _ = fixture(self.inputs[0], "甲", y=y, reason="")
            cut["matches"] = [
                {"char": "乙", "approval": {"sha256": old["乙"]["sha256"]}}
            ]
            save(self.inputs[0] / "detail/甲.json", cut)
            result = admit(self.inputs, "甲", replace=True, current=self.current)
            self.assertEqual(result["replaced_templates"], 1)
            self.assertEqual(result["new_templates"], 0)
            self.assertEqual(result["counts"], {"通过": 2})
        new = read(self.current / "round02/pool.json")
        self.assertNotEqual(old["甲"]["sha256"], new["甲"]["sha256"])
        self.assertEqual(old, read(initial / "round02/pool.json"))
        self.assertEqual(
            dual.run(self.current, self.root / "probe", limit=0)["pending"], 0
        )

    def test_fixed_source_can_update_result_without_replacing_donor(self):
        self.pol["seeds"]["甲"] = "fixed"
        plan = read(self.src / "plan.json")
        plan.update(policy=self.pol, source_evidence=incremental.evidence(self.pol["seeds"]))
        save(self.src / "plan.json", plan)
        first = admit(self.inputs, "甲", current=self.current)
        self.assertEqual(first["new_templates"], 0)
        old = digest((self.inputs[0] / "glyphs/甲.json").read_bytes())
        with self.assertRaisesRegex(ValueError, "已入库"):
            admit(self.inputs, "甲", replace=True, current=self.current)
        cut, _, _ = fixture(self.inputs[0], "甲", y=20, reason="")
        cut["matches"] = [{"char": "乙", "approval": {"sha256": "unknown"}}]
        save(self.inputs[0] / "detail/甲.json", cut)
        with self.assertRaisesRegex(ValueError, "迁移来源"):
            admit(self.inputs, "甲", replace=True, current=self.current)
        self.assertEqual(str(self.current.resolve()), first["current"])
        fixture(self.inputs[0], "甲", y=20, reason="")
        result = admit(self.inputs, "甲", replace=True, current=self.current)
        self.assertEqual(result["replaced_templates"], 0)
        self.assertEqual(result["replaced_results_only"], 1)
        plan = read(self.current / "plan.json")
        self.assertEqual(plan["increment"]["replaced_results_only"], {"甲": old})
        self.assertEqual(plan["policy"]["seeds"], {"甲": "fixed"})
        self.assertNotIn("甲", read(self.current / "round02/pool.json"))

    def test_failure_does_not_switch_current(self):
        qa = read(self.inputs[1] / "detail/乙-qa.json")
        qa["quad_checks"]["issues"] = ["conflict"]
        save(self.inputs[1] / "detail/乙-qa.json", qa)
        for paths, chars, replace in (
            (self.inputs, "甲乙", False),
            (self.inputs, "", True),
            (self.inputs * 2, "甲", False),
        ):
            with self.assertRaises(ValueError):
                admit(paths, chars, replace=replace, current=self.current)
            self.assertEqual(self.current.resolve(), self.src)
        self.assertEqual(admit(self.inputs, current=self.current)["new_templates"], 1)

    def test_reserve_needs_two_other_witnesses_and_matching_features(self):
        bank = empty_bank()
        vec = ["齐横", "无", "无", "无", "无"]
        bank["vectors"]["甲"] = [vec]
        delta = {"甲": (self.inputs[0], 1)}
        g = read(self.inputs[0] / "glyphs/甲.json")
        for k in ("乙", "乙"):
            append_sample(bank, k, 1, "横", vec, g)
        self.assertFalse(reserve(bank, delta, {}, 2))
        append_sample(bank, "丙", 1, "横", vec, g)
        bank["vectors"]["甲"] = [["齐横", "有", "无", "无", "无"]]
        self.assertFalse(reserve(bank, delta, {}, 2))
        bank["vectors"]["甲"] = [vec]
        (hit,) = reserve(bank, delta, {}, 2)
        self.assertEqual(hit["peers"], [["乙", 1], ["丙", 1]])
        self.assertEqual(bank["span_peers"], [3])
        self.assertFalse(reserve(bank, delta, {}, 2))
