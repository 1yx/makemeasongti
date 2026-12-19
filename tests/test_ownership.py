"""Run with .venv/bin/python tests/test_ownership.py from the project root."""

import sys
import unittest
from pathlib import Path

from shapely.geometry import box
from shapely.ops import unary_union

sys.path.insert(0, str(Path("engine").resolve()))
from audit import apply_verdict, audit as audit_paths, ownership_risks
import json
from seam_review import audit, straighten
from outlines import parse, shape
from ownership import inspect


class Ownership(unittest.TestCase):
    def test_serialized_bent_contact_and_recut(self):
        glyph = json.loads(Path("data/candidates/gsc1_quad3500/glyphs/鲫.json").read_text())
        names = [s[0] for s in json.loads(Path("data/catalog.json").read_text())
                 ["characters"]["鲫"]["sequence"]]
        hits = audit_paths(glyph, names)
        self.assertIn({"rule": "共用切分桥折返", "strokes": [2, 4]}, hits)
        checks = [dict(name=n, reason="") for n in names]
        audit(checks, hits)
        parts = [shape(parse(s)) for s in glyph["strokes"]]
        (fixed,), changes = straighten((parts,), checks)
        self.assertTrue(changes)
        self.assertFalse(ownership_risks(names, fixed))
        before, after = (unary_union([ps[1], ps[3]]) for ps in (parts, fixed))
        self.assertLess(before.symmetric_difference(after).area, .001)
        seam = fixed[1].intersection(fixed[3])
        self.assertEqual(seam.geom_type, "LineString")
        self.assertAlmostEqual(seam.length, 23.552)
        self.assertAlmostEqual(seam.bounds[1], seam.bounds[3])

    def test_zero_area_contour(self):
        self.assertEqual(parse("M 0 0 L 1 2 L 0 0 Z"), [])
        self.assertEqual(len(parse("M 0 0 L 1 2 L 0 0 Z M 0 0 L 10 0 L 10 10 Z")), 1)

    def test_cap(self):
        bar = box(0, 200, 500, 230)
        cap = box(200, 230, 260, 300)
        stem = box(200, 0, 260, 200)
        source = [bar.union(cap), stem]
        names = ["横", "竖"]
        unchanged, hits = inspect(names, source)
        self.assertEqual(unchanged, source)
        self.assertEqual(hits[0]["strokes"], [1, 2])
        qa = {
            "verdict": dict(
                blocking=[],
                reasons=[],
                suspect_strokes=[],
                stroke_checks=[],
                verdict="machine_pass",
            )
        }
        apply_verdict(qa, hits)
        self.assertEqual(qa["verdict"]["blocking"], ["stroke_ownership"])
        self.assertEqual(qa["verdict"]["verdict"], "needs_review")
        repaired, fixes = inspect(names, source, apply=True)
        self.assertEqual(fixes, hits)
        self.assertTrue(unary_union(repaired).equals(unary_union(source)))
        self.assertTrue(repaired[0].equals(bar))
        self.assertTrue(repaired[1].equals(box(200, 0, 260, 300)))
        self.assertFalse(inspect(names, repaired)[1])
        self.assertFalse(inspect(names, [source[0], box(220, 0, 280, 200)])[1])
        self.assertFalse(inspect(["横", "撇"], source)[1])


if __name__ == "__main__":
    unittest.main()
