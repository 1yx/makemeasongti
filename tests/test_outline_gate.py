import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from generate import generate

sys.path.insert(0, str(Path("engine").resolve()))
from outline_bank import mask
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
        label = "口部左竖"
        meta = dict(
            excluded="",
            classes={"扣": [label], "甲": [label]},
            roles={"扣": [label], "甲": [label]},
            labels=[["扣", 0, "竖", label], ["甲", 0, "竖", label]],
        )
        imgs, aspects = zip(
            *(mask([np.asarray(g.exterior.coords)]) for g in [self.old, self.good])
        )
        np.savez(
            file,
            meta=json.dumps(meta),
            images=np.packbits(np.array(imgs).reshape(2, -1), axis=1),
            aspects=aspects,
        )
        self.gate = OutlineGate(file, "", meta["classes"])
        self.addCleanup(self.gate.close)

    def test_frame_head_is_local_and_self_cannot_vote(self):
        def inspect(g):
            return self.gate.check("扣", [("竖", "口", 0)], [g], [])[0]

        bad = inspect(self.old)
        self.assertEqual(bad["reference"], "甲")
        self.assertLess(bad["whole"], bad["limits"][0])
        self.assertEqual(bad["reason"], "局部差异")
        self.assertFalse(inspect(self.good)["reason"])

    def test_no_cross_class_or_self_fallback(self):
        key = "竖", "口部左竖"
        self.gate.groups[key] = np.array([0])
        self.assertEqual(
            self.gate.compare("扣", *key, self.old)["reason"], "缺少独立样本"
        )
        self.assertEqual(
            self.gate.compare("扣", "竖", "单人旁竖", self.old)["reason"],
            "缺少同类样本",
        )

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

        with patch("generate.subprocess.run", side_effect=fake):
            generate("扣严", self.base, 1, "")
        self.assertEqual(calls, ["严"] * 3)
