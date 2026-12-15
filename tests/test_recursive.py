"""Run with .venv/bin/python tests/test_recursive.py."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import recursive
from bench.gsc_output import affected


class Recursive(unittest.TestCase):
    def test_only_passed_prior_round_donors(self):
        snapshots = []

        def generate(chars, out, j, excluded, pool):
            self.assertEqual(excluded, "一二三四五六")
            snapshots.append(list(recursive.read(pool)))
            (out / "detail").mkdir(parents=True)
            (out / "glyphs").mkdir()
            for k in chars:
                if k == "四":
                    continue
                state = "needs_review" if k == "二" else "machine_pass"
                qa = dict(verdict=dict(verdict=state, blocking=[]), ownership_checks=[])
                recursive.save(out / "detail" / f"{k}-qa.json", qa)
                recursive.save(out / "detail" / f"{k}-check.json", {})
                recursive.save(
                    out / "detail" / f"{k}.json",
                    dict(
                        matches=[
                            dict(
                                source=1,
                                count=1,
                                char=snapshots[-1][-1] if snapshots[-1] else "外",
                            )
                        ]
                    ),
                )
                recursive.save(out / "glyphs" / f"{k}.json", dict(char=k))

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(recursive, "generate", generate),
            patch.object(recursive, "retry"),
            patch.object(recursive, "package"),
            patch.object(
                recursive.pi_review,
                "review",
                side_effect=lambda base, cs, **kw: {
                    k: dict(verdict="pass", verdicts=["ok"]) for k in cs
                },
            ),
        ):
            out = Path(tmp)
            recursive.run("一二三四五六", out, 1, 2, mode="whole")
            self.assertEqual(snapshots, [[], ["一"], ["一", "三"]])
            self.assertEqual(
                json.loads((out / "lineage.json").read_text())["五"]["depth"], 3
            )
            recursive.run("一二三四五六", out, 1, 2, mode="whole")
            self.assertEqual(len(snapshots), 3)

            snapshots.clear()
            recursive.run("一二三四五六", out / "no_pi", 1, 2)
            self.assertEqual(snapshots, [[], [], []])
            self.assertEqual(recursive.read(out / "no_pi/pool.json"), {})

    def test_slot_inheritance(self):
        rows = [
            dict(char="甲", bad_slots=[3]),
            dict(char="乙", state="ok", parts=[dict(char="甲", start=2, slots=[6, 7])]),
            dict(
                char="丙",
                state="ok",
                bad_slots=[2],
                parts=[dict(char="乙", start=6, slots=[1, 2])],
            ),
        ]
        self.assertEqual(
            [(e["target"], e["stroke"], e["disagrees"]) for e in affected(rows)],
            [("乙", 7, None), ("丙", 2, True)],
        )


if __name__ == "__main__":
    unittest.main()
