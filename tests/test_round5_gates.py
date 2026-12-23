import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from shapely.geometry import box
from engine.pie_rules import double_seam, score
from engine.reference_pool import inspect_candidate, load_candidate
from generate import verify_batch
from reference_rounds import stamp


class Seams(TestCase):
    def test_distinct_edges_and_intact_corner(self):
        a, b, c = (0, 20), (10, 20), (10, 0)
        piece = box(0, 0, 10, 20)
        bar, stem = box(-20, 20, 30, 25), box(10, -10, 18, 40)
        self.assertTrue(double_seam(piece, a, b, c, [bar, stem]))
        for adjacent in ([bar], [stem], [bar.union(stem)], [bar, box(11, 0, 18, 40)]):
            self.assertFalse(double_seam(piece, a, b, c, adjacent))
        for bad in (piece.difference(box(9, 19, 11, 21)), piece.union(box(9, 18, 11, 19))):
            self.assertFalse(double_seam(bad, a, b, c, [bar, stem]))

    def test_taper_is_not_a_station_envelope(self):
        ref = list(range(70, 19, -5))
        model = dict(median=ref, low=ref, high=ref, features={}, scaled=[])
        def reason(width, covered=False):
            features = {} if covered else {"收笔切面": 15}
            return score(model, (None, dict(width=width, features=features)))["reason"]
        self.assertFalse(reason(ref))
        self.assertFalse(reason([70]*8 + [65, 45, 20]))
        self.assertFalse(reason([70]*11, True))
        for w in ([70]*11, [x*2 for x in ref], [x*.3 for x in ref],
                  [70, 60, 42, 47, *ref[4:]], [70, 65, 78, *ref[3:]]):
            self.assertTrue(reason(w))


class Recovery(TestCase):
    def test_browser_loss_retries_only_missing_and_isolates_failure(self):
        with TemporaryDirectory() as tmp:
            out = Path(tmp)
            detail = out / "detail"
            detail.mkdir()
            (out / "glyphs").mkdir()
            for k in "甲乙丙":
                (out / "glyphs" / f"{k}.json").write_text(json.dumps(dict(char=k)))
                (detail / f"{k}.json").write_text('{"outline_gate":{"passed":true}}')
            calls = []
            def browser(cmd, **kwargs):
                chars = cmd[-1]
                calls.append(chars)
                if len(chars) > 1:
                    (detail / f"{chars[0]}-qa.json").write_text("{}")
                return type("Exit", (), {"returncode": 1})
            with (out / "qa.log").open("w") as log, patch("generate.subprocess.run", browser):
                verify_batch(out, "甲乙丙", ["node"], {}, log)
            self.assertEqual(calls, ["甲乙丙", "乙丙", "丙"])
            self.assertTrue(stamp(out, "丙"))
            self.assertEqual(inspect_candidate("丙", *load_candidate(out, "丙"), None), ("执行异常", []))
            (out / "glyphs/丙.json").write_text('{"char":"丙","changed":true}')
            with self.assertRaises(ValueError):
                load_candidate(out, "丙")
