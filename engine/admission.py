"""Template approval belongs to a specific glyph version."""

import hashlib
import json
from pathlib import Path


def read(path):
    return json.loads(path.read_text())


def digest(payload):
    return hashlib.sha256(payload).hexdigest()


def accepted(record):
    return record.get("machine") == "machine_pass" and record.get("human") is True


def donor_holds(data=Path("data"), *, include_pending=True):
    """Characters requiring versioned repair evidence before donation."""
    result = {
        k for k, row in read(data / "rejected/index.json").items()
        if row["decision"] == "needs_repair"
    }
    pending = data / "dimension-reviews/dim3.json"
    if include_pending and pending.exists():
        result.update(read(pending)["rejected"])
    return result


def reviewed_machine_result(row, review):
    if row.get("s") == "machine_pass":
        return True
    if __package__:
        from .template_priority import explicit_confirmation
    else:
        from template_priority import explicit_confirmation
    return (row.get("s") == "needs_review" and row.get("ok") is True
            and row.get("r") == ["stroke_playback_review"]
            and review.get("confirmed_warnings") == row["r"]
            and review.get("decision") == "reviewed_pass"
            and explicit_confirmation(review))


def historical(data, excluded):
    status = read(data / "auto-status.json")["rows"]
    rejected = read(data / "rejected/index.json")
    overrides = read(data / "confirmed/index.json")
    for k, row in status.items():
        if (
            k in excluded
            or k in overrides
            or row.get("c") is not True
            or not row.get("a")
        ):
            continue
        file = data / "reviewed" / f"{k}.json"
        path = data / "reviews" / f"{ord(k):x}.json"
        if not path.exists() or not file.exists():
            continue
        r = read(path)
        if (
            r.get("char") != k
            or r.get("decision") not in ("reviewed_pass", "automatic_pass")
            or r.get("confirmed") is not True
            or not reviewed_machine_result(row, r)
            or row.get("v") != r["decision"]
        ):
            continue
        g = read(file)
        # Legacy reviews sign compact JSON, not the indented file.
        h = digest(json.dumps(g, ensure_ascii=False, separators=(",", ":")).encode())
        if (
            g.get("char") == k
            and h == r.get("glyph_sha256")
            and h != rejected.get(k, {}).get("glyph_sha256")
        ):
            yield k, file, digest(file.read_bytes()), "human"


def templates(data, excluded, *, include_pending=True):
    if __package__:
        from .rejected_layout import policies, verified_repair
    else:
        from rejected_layout import policies, verified_repair

    excluded = set(excluded)
    rules = policies(data, include_pending=include_pending)
    result = {k: (path, h, kind) for k, path, h, kind in historical(data, excluded | rules.keys())}
    index = data / "template-approvals.json"
    if not index.exists():
        return result
    rejected = read(data / "rejected/index.json")
    for k, record in read(index).items():
        if k in excluded or k in result or not accepted(record):
            continue
        file = data / record["file"]
        h = record["sha256"]
        if (
            not file.exists()
            or digest(file.read_bytes()) != h
            or h == rejected.get(k, {}).get("glyph_sha256")
        ):
            continue
        glyph = read(file)
        if k in rules and not (audit_pass(record) and verified_repair(rules[k], glyph, record)):
            continue
        if glyph.get("char") == k:
            result[k] = (file, h, "human")
    return result


def audit_pass(record):
    return (
        record.get("machine") == "machine_pass"
        and record.get("quad") == "pass"
        and bool(record.get("sha256"))
        and record.get("qa_sha256") == record["sha256"]
    )


def vetoes(data=Path("data")):
    """Only explicit human decisions can veto the exact file."""
    return {
        k: {r["glyph_sha256"]: "human"}
        for k, r in read(data / "rejected/index.json").items()
    }


def production_seeds(data, veto, *, include_pending=True):
    result = {
        k: r for k, r in templates(data, "", include_pending=include_pending).items()
        if r[1] not in veto.get(k, {})
    }
    index = data / "quad-templates.json"
    if not index.exists():
        return result
    from engine.rejected_layout import policies, verified_repair

    locked = set(read(data / "confirmed/index.json"))
    rules = policies(data, include_pending=include_pending)
    for k, row in read(index).items():
        if k in locked or not audit_pass(row) or row["sha256"] in veto.get(k, {}):
            continue
        current = result.get(k)
        # A challenger may only replace the exact incumbent that it beat.
        if (current[1] if current else None) != row.get("replaces"):
            continue
        f = data / row["file"]
        if (
            f.exists()
            and digest(f.read_bytes()) == row["sha256"]
            and (glyph := read(f)).get("char") == k
            and (k not in rules or verified_repair(rules[k], glyph, row))
        ):
            result[k] = (f, row["sha256"], "quad")
    return result


def validate_promoted(data, pool, promoted):
    """Never trust a pool snapshot to waive a newer human rejection."""
    from engine.rejected_layout import policies, verified_repair

    rules = policies(data)
    for k in promoted.keys() & rules.keys():
        record = promoted[k]
        raw = (pool.parent / "glyphs" / f"{k}.json").read_bytes()
        glyph = json.loads(raw)
        if (glyph.get("char") != k or digest(raw) != record["sha256"]
                or not verified_repair(rules[k], glyph, record)):
            raise ValueError("unverified repair " + k)
