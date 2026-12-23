import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path("engine").resolve()))
from admission import accepted, templates, digest, production_seeds


class Admission(unittest.TestCase):
    def test_and_gate(self):
        for status in ("machine_pass", "needs_review", None):
            for human in (True, False):
                self.assertEqual(
                    accepted(dict(machine=status, human=human)),
                    status == "machine_pass" and human,
                )
        self.assertFalse(accepted(dict(machine="machine_pass", verdict="pass")))

    def test_version_and_holdout(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            def write(name, obj):
                p = root / name
                p.parent.mkdir(exist_ok=True)
                p.write_text(json.dumps(obj, ensure_ascii=False))
                return p

            write("confirmed/index.json", {})
            write("rejected/index.json", {})
            row = dict(s="machine_pass", c=True, a=True, v="automatic_pass")
            write("auto-status.json", dict(rows={"甲": row}))
            p = write("reviewed/甲.json", dict(char="甲"))
            h = digest('{"char":"甲"}'.encode())
            r = dict(
                char="甲", confirmed=True, decision="automatic_pass", glyph_sha256=h
            )
            write("reviews/7532.json", r)
            q = write("乙.json", dict(char="乙"))
            write(
                "template-approvals.json",
                {
                    "乙": dict(
                        machine="machine_pass",
                        human=True,
                        file="乙.json",
                        sha256=digest(q.read_bytes()),
                    )
                },
            )
            self.assertEqual(set(templates(root, "")), set("甲乙"))
            self.assertEqual(set(templates(root, "乙")), set("甲"))
            # Neither an older review nor a different passing version may donate.
            write(
                "rejected/index.json",
                {
                    k: dict(decision="needs_repair", glyph_sha256="other")
                    for k in "甲乙丙"
                },
            )
            new = write("丙.json", dict(char="丙"))
            sha = digest(new.read_bytes())
            write(
                "quad-templates.json",
                {
                    "丙": dict(
                        machine="machine_pass",
                        quad="pass",
                        file=new.name,
                        sha256=sha,
                        qa_sha256=sha,
                    )
                },
            )
            self.assertFalse(templates(root, ""))
            self.assertFalse(production_seeds(root, {}))
            write("rejected/index.json", {})
            self.assertEqual(set(production_seeds(root, {})), set("甲乙丙"))
            write("reviews/7532.json", dict(r, confirmed=False))
            self.assertEqual(set(templates(root, "")), set("乙"))
            write("reviews/7532.json", r)
            write("auto-status.json", dict(rows={"甲": dict(row, s="needs_review")}))
            self.assertEqual(set(templates(root, "")), set("乙"))
            write("auto-status.json", dict(rows={"甲": row}))
            for f in (p, q):
                f.write_text('{"char":"' + f.stem + '","strokes":[]}')
            self.assertFalse(templates(root, ""))

    def test_confirmed_playback_warning_only(self):
        from admission import reviewed_machine_result
        proof = dict(glyph_sha256="version", revision="revision")
        row = dict(s="needs_review", ok=True, r=["stroke_playback_review"])
        review = dict(proof, confirmed=True, human_confirmation=proof,
                      decision="reviewed_pass", confirmed_warnings=row["r"])
        self.assertTrue(reviewed_machine_result(row, review))
        for change in [dict(ok=False), dict(s="stale"), dict(r=[]),
                       dict(r=row["r"] + ["uncertain_stroke_correspondence"])]:
            self.assertFalse(reviewed_machine_result(row | change, review))
        for change in [dict(confirmed_warnings=[]), dict(glyph_sha256="other"),
                       dict(confirmed=False), dict(decision="automatic_pass")]:
            self.assertFalse(reviewed_machine_result(row, review | change))
