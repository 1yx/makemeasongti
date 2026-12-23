import unittest
from pathlib import Path
import json
from engine.outlines import shape, parse
from engine.ti_checks import apply_ti_checks

CASES = {"距": 7, "冲": 2, "逊": 3, "打": 3, "次": 2, "地": 3, "汉": 3}


def damage(g, stroke, mode):
    i = stroke - 1
    line = g["medians"][i]
    if mode == "reverse":
        line.reverse()
    elif mode == "foreign":
        # Jump to a real endpoint outside the target region, keeping the start intact.
        candidates = [
            p
            for j, m in enumerate(g["medians"])
            if j != i
            for p in (m[0], m[-1])
            if p[0] > line[0][0] and p[1] > line[0][1]
        ]
        line.append(
            max(
                candidates, key=lambda p: sum((v - w) ** 2 for v, w in zip(p, line[-1]))
            )
        )
    else:
        raise ValueError(mode)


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
