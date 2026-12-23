import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from engine.admission import digest, production_seeds, validate_promoted
from engine.rejected_layout import (
    conflicts, decision, geometry, ledger, policies, reference_allowed, repair_proof,
    verified_repair,
)
from generate import effective_verdict


def bar(y):
    return f"M 0 {y} L 100 {y} L 100 {y+10} L 0 {y+10} Z"


class RepairVersions(unittest.TestCase):
    def setUp(self):
        self.paths = [bar(0), bar(50)]
        self.lines = [[[0, 5], [100, 5]], [[0, 55], [100, 55]]]
        self.old = {"old": decision(self.paths, [1], self.lines)}
        self.new = dict(char="甲", strokes=[bar(4), bar(50)], medians=self.lines)

    def test_stroke_veto_survives_changes_elsewhere(self):
        alternate = "M 100 10 L 100 0 L 0 0 L 0 10 Z"
        g = dict(self.new, strokes=[alternate, bar(60)], medians=self.lines[::-1])
        self.assertEqual(conflicts(self.old, geometry(g["strokes"])), [1])
        self.assertIsNone(repair_proof(self.old, g))
        self.assertFalse(reference_allowed(self.old, 1, alternate))
        self.assertTrue(reference_allowed(self.old, 2, self.paths[1]))
        qa = dict(verdict=dict(glyph_sha256="new", blocking=[], verdict="machine_pass"))
        with patch("engine.rejected_layout.ledger", return_value={"甲": self.old}):
            self.assertTrue(effective_verdict("甲", qa, g)["blocking"])
            self.assertFalse(effective_verdict("甲", qa, self.new)["blocking"])

    def test_all_reported_slots_and_prior_versions(self):
        history = {"old": decision(self.paths, [1, 2])}
        self.assertEqual(conflicts(history, geometry(self.new["strokes"])), [2])
        history["older"] = decision([bar(4), bar(70)], [1])
        self.assertEqual(conflicts(history, geometry(self.new["strokes"])), [1, 2])

    def test_unlocated_and_unavailable_rejections(self):
        unknown = {"old": None}
        self.assertIsNone(repair_proof(unknown, self.new))
        full = {"old": decision(self.paths, [])}
        self.assertIsNone(repair_proof(full, dict(self.new, strokes=self.paths, medians=self.lines[::-1])))
        self.assertFalse(reference_allowed(full, 2, self.paths[1]))
        self.assertTrue(repair_proof(full, self.new))

    def test_repaired_donor_must_pass_and_bind_to_current_policy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def write(name, value):
                p = root / name
                p.parent.mkdir(exist_ok=True)
                p.write_text(json.dumps(value))
                return p

            write("confirmed/index.json", {})
            write("auto-status.json", {"rows": {}})
            write("rejected/index.json", {"甲": dict(decision="needs_repair", glyph_sha256="old")})
            write("rejected/versions.json", {"甲": self.old})
            f = write("glyphs/甲.json", self.new)
            h = digest(f.read_bytes())
            record = dict(file="glyphs/甲.json", sha256=h, qa_sha256=h,
                          machine="machine_pass", quad="pass", replaces=None)
            pool = {"甲": record}
            write("quad-templates.json", pool)
            self.assertFalse(production_seeds(root, {}))
            record["repair"] = repair_proof(policies(root)["甲"], self.new)
            write("quad-templates.json", pool)
            self.assertIn("甲", production_seeds(root, {}))
            validate_promoted(root, root / "pool.json", pool)
            self.assertFalse(verified_repair(self.old, dict(self.new, medians=self.lines[::-1]), record))
            write("quad-templates.json", {"甲": dict(record, quad="review")})
            self.assertFalse(production_seeds(root, {}))
            write("dimension-reviews/dim3.json", {"rejected": {"甲": "another"}})
            with self.assertRaises(ValueError):
                validate_promoted(root, root / "pool.json", pool)

    def test_additional_reviewed_versions_are_pinned(self):
        from bench.rejected_suite import REJECTED_OUTLINES
        for k, slots in REJECTED_OUTLINES.items():
            for slot, path in slots.items():
                self.assertFalse(reference_allowed(ledger()[k], int(slot), path))
