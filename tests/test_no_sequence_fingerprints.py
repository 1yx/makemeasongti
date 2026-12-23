"""Guard against fixed stroke signatures in production Python rules."""

import ast
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def fixed_length(node, names):
    if isinstance(node, (ast.List, ast.Tuple)) and all(
        isinstance(e, ast.Constant) and e.value in names for e in node.elts
    ):
        return len(node.elts)
    if isinstance(node, ast.BinOp):
        if isinstance(node.op, ast.Add):
            return fixed_length(node.left, names) + fixed_length(node.right, names)
        if (
            isinstance(node.op, ast.Mult)
            and isinstance(node.right, ast.Constant)
            and isinstance(node.right.value, int)
        ):
            return fixed_length(node.left, names) * node.right.value
    return 0


def violations(source, names):
    tree = ast.parse(source)
    # A list of allowed names in a membership test is not an ordered pattern.
    unordered = {
        c.comparators[0]
        for c in ast.walk(tree)
        if isinstance(c, ast.Compare) and isinstance(c.ops[0], (ast.In, ast.NotIn))
    }
    for node in ast.walk(tree):
        if node not in unordered and fixed_length(node, names) >= 5:
            yield node.lineno
        if isinstance(node, ast.BoolOp):
            # Also catch adjacent slices tested together, including early exits
            # written as an OR of inequalities.
            totals = {}
            for c in node.values:
                if not isinstance(c, ast.Compare) or not isinstance(
                    c.ops[0], (ast.Eq, ast.NotEq)
                ):
                    continue
                if not isinstance(c.left, ast.Subscript) or not isinstance(
                    c.left.slice, ast.Slice
                ):
                    continue
                key = ast.dump(c.left.value)
                totals[key] = totals.get(key, 0) + fixed_length(c.comparators[0], names)
            if any(n >= 5 for n in totals.values()):
                yield node.lineno


class NoSequenceFingerprints(unittest.TestCase):
    def test_fixed_sequences_and_split_guards(self):
        names = {"横", "竖", "点", "撇", "捺"}
        for expr in (
            'group(i, ["横","横","竖","点","撇"])',
            'names[i:i+5] == ["横"] * 5',
            'names[i:i+3] == ["横","横","竖"] and names[i+3:i+5] == ["点","撇"]',
        ):
            self.assertTrue(list(violations(expr, names)), expr)
        self.assertFalse(list(violations('name in ("横","竖","点","撇","捺")', names)))

    def test_engine_has_no_fixed_long_sequence(self):
        chars = json.loads((ROOT / "data/catalog.json").read_text())["characters"]
        names = {s[0] for row in chars.values() for s in row["sequence"]}
        hits = {
            f"{path.name}:{line}"
            for path in (ROOT / "engine").rglob("*.py")
            for line in violations(path.read_text(), names)
        }
        self.assertFalse(hits, sorted(hits))
