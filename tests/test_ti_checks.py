import unittest
from pathlib import Path
import json
from engine.outlines import shape, parse
from engine.ti_checks import apply_ti_checks
from bench.ti_pi import CASES, damage


class TiChecks(unittest.TestCase):
    def test_endpoint_counterexamples(self):
        for k, n in CASES.items():
            for mode in ("normal", "reverse", "foreign"):
                with self.subTest(char=k, mode=mode):
                    g = json.loads(Path(f"data/reviewed/{k}.json").read_text())
                    if mode != "normal":
                        damage(g, n, mode)
                    qa = {
                        "verdict": dict(
                            verdict="machine_pass",
                            blocking=[],
                            reasons=[],
                            suspect_strokes=[],
                            stroke_checks=[],
                        )
                    }
                    apply_ti_checks(
                        qa,
                        [{"stroke": n}],
                        g["medians"],
                        [shape(parse(p)) for p in g["strokes"]],
                    )
                    v = qa["verdict"]
                    self.assertEqual(
                        v["blocking"], [] if mode == "normal" else ["ti_endpoints"]
                    )
                    if mode != "normal":
                        self.assertEqual(v["suspect_strokes"], [n])
                        self.assertEqual(v["verdict"], "needs_review")
                        self.assertIn(
                            "颠倒" if mode == "reverse" else "越界",
                            v["stroke_checks"][0]["detail"],
                        )
