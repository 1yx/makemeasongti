"""Inspection starts with pixels and paths. No inference artifact is available."""

import ast
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from songti.files import filename, write
from songti.inspect import independent
from songti.inspect.runner import Sample, preflight, screen_findings
from songti.regression import score
from songti.volume import require_complete

STROKE = "M 100 390 L 100 450 L 890 450 L 890 390 Z"
FORWARD = [[110, 420], [880, 420]]


class IndependentEvidence(unittest.TestCase):
    def measure(self, line, ink=STROKE, char="甲"):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            inventory = {char: dict(official=None)}
            write(root / "font-inputs" / filename(char), dict(path=ink, char=char))
            path = root / "art.json"
            write(path, dict(char=char, strokes=[STROKE], medians=[line]))
            with (
                patch.object(independent, "root", return_value=root),
                patch.object(independent, "sources", return_value=(inventory, {char: "1"}, {})),
            ):
                return independent.inspect(char, path)

    def test_unchanged_ink_does_not_prove_direction(self):
        forward = self.measure(FORWARD)
        reversed_stroke = self.measure(FORWARD[::-1])
        self.assertEqual(forward["pixels"], [0, 0])
        self.assertEqual(forward["issues"], [])
        self.assertEqual(reversed_stroke["pixels"], [0, 0])
        self.assertIn(["方向与笔类冲突", 1], [v[:2] for v in reversed_stroke["issues"]])

    def test_measurements_do_not_depend_on_identifier(self):
        self.assertEqual(
            self.measure(FORWARD[::-1], char="甲")["issues"],
            self.measure(FORWARD[::-1], char="乙")["issues"],
        )

    def test_ink_loss_and_escaped_axis_are_measured_separately(self):
        enlarged = STROKE.replace("390", "350")
        result = self.measure([[110, 470], [880, 470]], ink=enlarged)
        self.assertGreater(result["pixels"][0], 0)
        self.assertIn("中线越界", [r[0] for r in result["issues"]])

    def test_disconnected_bar_uses_each_connected_rail_separately(self):
        from shapely.geometry import MultiPolygon, Polygon, box

        from songti.inspect.rails import rail_checks

        lines = [[[100, 300], [100, 50]], [[100, 300], [350, 300]]]
        stem = box(80, 40, 120, 300)
        tip = Polygon([(75, 315), (90, 334), (120, 315)])
        bar = box(75, 285, 355, 315)
        distant = box(400, 280, 440, 330)
        hooked = bar.union(tip)
        expected = [dict(kind="框角越过竖轴", strokes=[1, 2], rise=19.0, at=[100, 334])]
        for shape in [hooked, MultiPolygon([distant, hooked]), MultiPolygon([hooked, distant])]:
            self.assertEqual(list(rail_checks([stem, shape], lines)), expected)
        separate = MultiPolygon([bar, box(70, 330, 97, 349)])
        self.assertEqual(list(rail_checks([stem, separate], lines)), [])

    def test_browser_fails_closed(self):
        clean = dict(loss=0, added=0)
        runtime = dict(version="v", kai="k")
        data = dict(version="v", font="k", source="i", sha256="d", normal=clean, area=clean)
        self.assertFalse(screen_findings(data, "d", "i", runtime))
        self.assertTrue(screen_findings(dict(data, area={}), "d", "i", runtime))
        self.assertTrue(screen_findings(dict(data, normal=dict(clean, loss=1)), "d", "i", runtime))
        with self.assertRaises(ValueError):
            screen_findings(data, "edited", "i", runtime)

    def test_missing_input_never_becomes_a_clean_record(self):
        with TemporaryDirectory() as tmp:
            key = Sample("1", "甲", Path(tmp) / "absent.json")
            self.assertEqual(preflight(key, 1), (None, "无成稿"))
            write(key.path, dict(char="甲", strokes=["M 1 2 Z"], medians=[FORWARD]))
            self.assertTrue(preflight(key, 1)[1])

    def test_rejects_unrelated_stroke_as_a_hit(self):
        label = dict(group="rejected", char="甲", focus=[2], sha256="a")
        row = dict(char="甲", sha256="a", issues=[dict(kind="defect", strokes=[1])])
        counts = score([label], {("rejected", "甲"): row})["counts"]["rejected"]
        self.assertEqual(counts["flagged"], 1)
        self.assertEqual(counts["unrelated_only"], 1)
        self.assertEqual(counts["target_hits"], 0)
        with self.assertRaises(ValueError):
            score([dict(label, sha256="b")], {("rejected", "甲"): row})

    def test_incomplete_universe_blocks_publication(self):
        stats = dict(total=1, passed=1, flagged=0, review="")
        row = dict(issues=[], evidence="ok")
        results = {f"{ord('甲'):x}": row}
        require_complete(stats, {"甲": 1}, results)
        with self.assertRaises(ValueError):
            require_complete(stats, {"甲": 1, "乙": 1}, results)
        with self.assertRaises(ValueError):
            require_complete(dict(stats, flagged=1), {"甲": 1}, results)
        row["issues"] = [{"kind": "pending"}]
        with self.assertRaises(ValueError):
            require_complete(stats, {"甲": 1}, results)

    def _dependencies(self, paths):
        """Resolve the package root of imports, including functions with local imports."""
        for path in paths:
            tree = ast.parse(path.read_text(encoding="utf-8"))
            for node in ast.walk(tree):
                if isinstance(node, ast.ImportFrom):
                    self.assertFalse(node.level, path.name)
                    names = [node.module]
                elif isinstance(node, ast.Import):
                    names = [item.name for item in node.names]
                else:
                    continue
                for module in names:
                    parts = module.split(".")
                    if parts[0] == "songti":
                        yield path, ".".join(parts[:2])

    def test_import_boundary_in_both_directions(self):
        src = Path(independent.__file__).parent.parent
        common = {"geometry", "files", "batch", "paths"}
        sources = {src / f"{name}.py" for name in common}
        for path, dep in self._dependencies(sources):
            self.assertIn(dep, {f"songti.{name}" for name in common}, (path.name, dep))

        inspected = [*(src / "inspect").rglob("*.py"), src / "regression.py"]
        for path, dep in self._dependencies(inspected):
            self.assertIn(
                dep, {f"songti.{name}" for name in common | {"inspect"}}, (path.name, dep)
            )

        generated = [*(src / "cut").rglob("*.py"), *(src / "repair").rglob("*.py")]
        generated.extend(src / f"{name}.py" for name in ("prepare", "infer", "worklog"))
        allowed = common | {"worklog", "cut", "repair", "prepare", "infer"}
        for path, dep in self._dependencies(generated):
            self.assertIn(dep, {f"songti.{name}" for name in allowed}, (path.name, dep))
