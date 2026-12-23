"""Versioned human cut decisions. A changed median cannot repair a cut."""
import json
from functools import lru_cache
from hashlib import sha256
from pathlib import Path

import shapely as sh

if __package__:
    from .outlines import parse, shape
else:
    from outlines import parse, shape


def signature(parts):
    return sha256(
        b"".join(
            sh.normalize(sh.set_precision(g, 0.01)).simplify(0.02).wkb for g in parts
        )
    ).hexdigest()


def fingerprint(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def geometry(paths):
    return [shape(parse(s)) for s in paths]


def decision(paths, slots, medians=None):
    parts = geometry(paths)
    if not parts or any(i < 1 or i > len(parts) for i in slots):
        raise ValueError("invalid rejected stroke")
    return dict(layout=signature(parts), count=len(parts),
                strokes={str(i): signature([parts[i-1]]) for i in slots},
                medians={str(i): fingerprint(medians[i-1]) for i in slots} if medians else {})


def policies(data=Path("data"), *, include_pending=True):
    """Unknown versions may be regenerated but cannot donate until pinned."""
    def read(name):
        p = data / name
        return json.loads(p.read_text()) if p.exists() else {}

    frozen = read("rejected/versions.json")
    records = read("rejected/index.json")
    active = {k: {r["glyph_sha256"]} for k, r in records.items()
              if r["decision"] == "needs_repair"}
    if include_pending:
        pending = read("dimension-reviews/dim3.json")
        for k, version in pending.get("rejected", {}).items():
            active.setdefault(k, set()).add(version)
            pin = pending.get("layouts", {}).get(k)
            if pin and pin["version"] == version:
                frozen.setdefault(k, {}).setdefault(version, pin["decision"])
    result = {}
    for k, versions in active.items():
        history = frozen.get(k, {})
        result[k] = history | {v: history.get(v) for v in versions}
    return result


@lru_cache(maxsize=1)
def ledger():
    return policies()


def conflicts(history, parts):
    """Return the rejected slots still present. Slot 0 denotes a whole cut."""
    if not history:
        return []
    bad = set()
    layout = signature(parts)
    for row in history.values():
        if not row:
            continue
        if len(parts) != row["count"] or layout == row["layout"]:
            bad.add(0)
        for slot, old in row["strokes"].items():
            i = int(slot)
            if i <= len(parts) and signature([parts[i-1]]) == old:
                bad.add(i)
    return sorted(bad)


def rejected(k, parts):
    return bool(conflicts(ledger().get(k), parts))


def reference_allowed(history, slot, path):
    """Check rejection only. The independent pin and QA are still required."""
    if not history:
        return True
    current = signature(geometry([path]))
    return all(row and row["strokes"] and 1 <= slot <= row["count"]
               and row["strokes"].get(str(slot)) != current for row in history.values())


def repair_proof(history, glyph):
    """Bind a new candidate to the decisions it actually resolves."""
    paths = glyph.get("strokes", [])
    lines = glyph.get("medians", [])
    if not history or not all(history.values()) or not paths or len(paths) != len(lines):
        return None
    parts = geometry(paths)
    if any(p.is_empty or not p.is_valid for p in parts) or conflicts(history, parts):
        return None
    slots = sorted({int(i) for row in history.values() for i in row["strokes"]})
    return dict(policy=fingerprint(history), **decision(paths, slots, lines))


def verified_repair(history, glyph, record):
    return bool(record.get("repair") and record["repair"] == repair_proof(history, glyph))
