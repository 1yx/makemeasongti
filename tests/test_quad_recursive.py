import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import recursive
from engine.admission import audit_pass


class QuadProduction(unittest.TestCase):
    def test_admit_exact_version(self):
        entry = dict(machine="machine_pass", quad="pass", sha256="v1", qa_sha256="v1")
        self.assertTrue(audit_pass(entry))
        self.assertTrue(audit_pass(dict(entry, pi_verdict="fail")))
        for change in [
            dict(machine="needs_review"),
            dict(quad=None),
            dict(qa_sha256="v2"),
        ]:
            self.assertFalse(audit_pass({**entry, **change}))

    def test_veto_seed_priority_and_later_rounds(self):
        snapshots = []

        def glyph_hash(k):
            return hashlib.sha256(('{"char": "' + k + '"}').encode()).hexdigest()

        def simulate(batch, dest, workers, excluded, pool):
            self.assertEqual(excluded, "")
            donors = recursive.read(pool)
            snapshots.append(list(donors))
            (dest / "detail").mkdir(parents=True)
            (dest / "glyphs").mkdir()
            for k in batch:
                recursive.save(dest / f"glyphs/{k}.json", dict(char=k))
                matches = []
                if donors:
                    parent = next(reversed(donors))
                    matches.append(
                        dict(
                            char=parent, approval=dict(sha256=donors[parent]["sha256"])
                        )
                    )
                recursive.save(dest / f"detail/{k}.json", dict(matches=matches))
                recursive.save(dest / f"detail/{k}-check.json", {})
                v = dict(
                    glyph_sha256=glyph_hash(k), verdict="machine_pass", blocking=[]
                )
                if k == "丁":
                    v["verdict"] = "needs_review"
                recursive.save(
                    dest / f"detail/{k}-qa.json",
                    dict(verdict=v, ownership_checks=[], quad_checks=dict(issues=[])),
                )

        with (
            tempfile.TemporaryDirectory() as d,
            patch.object(
                recursive,
                "production_seeds",
                return_value={"甲": (None, "original", "human")},
            ),
            patch.object(
                recursive,
                "vetoes",
                return_value={
                    "乙": {glyph_hash("乙"): "human"},
                    "丙": {"old": "human"},
                },
            ),
            patch.object(recursive, "donor_holds", return_value={"戊"}),
            patch.object(recursive, "generate", simulate),
            patch.object(recursive, "retry"),
            patch.object(recursive, "package"),
        ):
            p = Path(d)
            for _ in range(2):
                recursive.run("甲乙丙丁戊己", p, 1, 2, quad=True)
            self.assertEqual(snapshots, [[], [], ["丙"]])
            self.assertEqual(list(recursive.read(p / "pool.json")), list("丙己"))
            line = recursive.read(p / "lineage.json")
            self.assertEqual(line["乙"]["veto"], "human")
            self.assertEqual(line["戊"]["veto"], "needs_repair")
            self.assertEqual(line["己"]["parents"], ["丙"])

    def test_exact_swap_requires_order_and_stable_geometry(self):
        from bench.quad_promote import reordered

        a = [[0, 200], [200, 200]]
        b = [[0, 100], [200, 100]]
        p = "M 0 190 L 200 190 L 200 210 L 0 210 Z"
        q = "M 0 90 L 200 90 L 200 110 L 0 110 Z"
        old = dict(medians=[b, a], strokes=[q, p])
        new = dict(medians=[a, b], strokes=[p, q])
        issues = [dict(axis="order", strokes=[i]) for i in [1, 2]]
        self.assertTrue(reordered(old, new, ["横", "横"], issues))
        self.assertFalse(reordered(new, old, ["横", "横"], issues))
        self.assertFalse(reordered(old, new, ["横", "横"], []))
        self.assertFalse(
            reordered(old, dict(new, strokes=[q, p]), ["横", "横"], issues)
        )

    def test_frame_checks_both_ends(self):
        from engine.quad_audit import frame_gaps
        from shapely.geometry import box

        seq = [["竖", "口", 0], ["横折", "口", 1], ["横", "口", 2]]
        lines = [
            [[30, 310], [30, 0]],
            [[60, 300], [400, 300], [400, 0]],
            [[61, 50], [369, 50]],
        ]
        polys = [box(0, 0, 60, 330), box(370, 0, 430, 300), box(60, 35, 370, 65)]
        self.assertEqual(frame_gaps(lines, polys, seq), [])
        lines[2] = [[105, 50], [350, 50]]
        self.assertEqual(
            frame_gaps(lines, polys, seq), [dict(stroke=3, start=45, end=20)]
        )
        self.assertEqual(frame_gaps(lines, polys, []), [])

    def test_production_choice_binds_both_versions(self):
        from engine.admission import production_seeds

        with (
            tempfile.TemporaryDirectory() as d,
            patch("engine.admission.templates") as initial,
        ):
            p = Path(d)
            (p / "rejected").mkdir()
            recursive.save(p / "rejected/index.json", {})
            (p / "confirmed").mkdir()
            recursive.save(p / "confirmed/index.json", {})
            prior = (p / "old.json", "old", "human")
            initial.return_value = {"甲": prior}
            new = p / "new.json"
            recursive.save(new, dict(char="甲"))
            h = hashlib.sha256(new.read_bytes()).hexdigest()
            row = dict(
                machine="machine_pass",
                quad="pass",
                sha256=h,
                qa_sha256=h,
                file=new.name,
                replaces="old",
            )
            recursive.save(p / "quad-templates.json", {"甲": row})
            self.assertEqual(production_seeds(p, {})["甲"], (new, h, "quad"))
            self.assertEqual(production_seeds(p, {"甲": {h: "human"}})["甲"], prior)
            initial.return_value = {"甲": (p / "changed.json", "other", "pi")}
            self.assertEqual(production_seeds(p, {})["甲"][1], "other")
            initial.return_value = {"甲": prior}
            recursive.save(
                p / "confirmed/index.json", {"甲": {"decision": "reviewed_pass"}}
            )
            self.assertEqual(production_seeds(p, {})["甲"], prior)
