"""Template approval belongs to a specific glyph version."""

import hashlib
import json
from pathlib import Path


def read(path):
    return json.loads(path.read_text())


def digest(payload):
    return hashlib.sha256(payload).hexdigest()


def accepted(record):
    return record.get("machine") == "machine_pass" and (
        record.get("human") is True or record.get("pi_verdict") == "pass"
    )


def historical(data, excluded):
    status = read(data / "auto-status.json")["rows"]
    rejected = read(data / "rejected/index.json")
    overrides = read(data / "confirmed/index.json")
    for k, row in status.items():
        if (
            k in excluded
            or k in overrides
            or row.get("s") != "machine_pass"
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


def templates(data, excluded):
    excluded = set(excluded)
    result = {k: (path, h, kind) for k, path, h, kind in historical(data, excluded)}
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
        if read(file).get("char") == k:
            result[k] = (file, h, "human" if record.get("human") else "pi")
    return result
