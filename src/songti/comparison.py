"""Describe paired outcomes for two sets of drafts under one inspector.

Only reads completed audits. Never selects, moves or alters any glyph.
"""

from __future__ import annotations

import json
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from songti.files import checksum, encode, filename, new_directory, read, verified, write

STATES = ("passed", "review", "missing")


def state(row: dict) -> str:
    if row["sha256"] is None:
        if not row["issues"]:
            raise ValueError("A missing drawing must have a finding")
        return "missing"
    if row["issues"]:
        return "review"
    if not row.get("evidence"):
        raise ValueError("A clean record needs inspection evidence")
    return "passed"


@dataclass(frozen=True)
class Audit:
    fingerprint: str
    meta: dict
    rows: dict

    @classmethod
    def load(cls, folder: Path) -> Audit:
        path = folder / "summary.json"
        meta = read(path)
        rows = json.loads(verified(folder / "results.json", meta["results"]))
        if not rows or len(rows) != meta["total"]:
            raise ValueError(f"Incomplete inventory in {folder}")
        pending = []
        for key, row in rows.items():
            if filename(row["char"]) != f"{key}.json":
                raise ValueError(f"Character mismatch for {key}")
            if state(row) != "passed":
                pending.append(row["char"])
        if (
            len(pending) != meta["flagged"]
            or len(rows) - len(pending) != meta["passed"]
            or "".join(pending) != meta["review"]
        ):
            raise ValueError(f"Inconsistent review list in {folder}")
        return cls(checksum(path), meta, rows)

    def counts(self) -> dict:
        counts = Counter(map(state, self.rows.values()))
        return {s: counts[s] for s in STATES}


def compare(before: Path, after: Path, output: Path | None = None) -> dict:
    a, b = Audit.load(before), Audit.load(after)
    if list(a.rows) != list(b.rows):
        raise ValueError("Input inventories or character order do not match")
    for field in ("inspector", "references", "runtime"):
        if a.meta[field] != b.meta[field]:
            raise ValueError(f"Cannot compare different {field} values")

    transitions = {s: dict.fromkeys(STATES, 0) for s in STATES}
    changes = []
    for key, old in a.rows.items():
        new = b.rows[key]
        left, right = state(old), state(new)
        transitions[left][right] += 1
        if old["sha256"] == new["sha256"]:
            if old != new:
                raise ValueError(f"Different results for the same bytes: {old['char']}")
            continue
        changes.append(dict(char=old["char"], before=left, after=right, old=old, new=new))

    result = dict(
        total=len(a.rows),
        changed=len(changes),
        before=a.counts(),
        after=b.counts(),
        transitions=transitions,
        gained=transitions["review"]["passed"] + transitions["missing"]["passed"],
        lost=transitions["passed"]["review"] + transitions["passed"]["missing"],
        audits=[a.fingerprint, b.fingerprint],
    )
    if output is not None:
        with new_directory(output) as folder:
            with (folder / "changes.jsonl").open("wb") as rows:
                for item in changes:
                    rows.write(encode(item) + b"\n")
            write(folder / "summary.json", result)
    return result
