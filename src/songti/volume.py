"""Build a distributable volume only from the exact drawings that were inspected."""

from __future__ import annotations

import json
import shutil
from collections import Counter
from pathlib import Path

from songti.batch import Progress, check_glyph
from songti.files import (
    checksum,
    digest,
    encode,
    filename,
    new_directory,
    read,
    snapshot,
    verified,
    verify_snapshot,
    write,
)
from songti.inspect.runner import inspector_id, screen_findings


def require_complete(summary: dict, table: dict, rows: dict) -> None:
    ids = [f"{ord(char):x}" for char in table]
    if not ids or list(rows) != ids or summary["total"] != len(ids):
        raise ValueError("Audit does not cover the entire inventory in source order")
    if summary["passed"] != len(ids) or summary["flagged"] or summary["review"]:
        raise ValueError("Unresolved drawings prevent publication")
    if any(row["issues"] or not row.get("evidence") for row in rows.values()):
        raise ValueError("Missing or adverse inspection evidence")


def checked_drawing(
    char: str, code: str, row: dict, runtime: dict, reference: Path, drawings: Path, audit: Path
) -> tuple[bytes, dict]:
    name = filename(char)
    sha = row["sha256"]
    raw = verified(drawings / "glyphs" / name, sha)
    glyph = json.loads(raw)
    check_glyph(glyph, char, len(code))
    proof = json.loads(verified(audit / "evidence" / name, row["evidence"]))
    screen = json.loads(verified(audit / "browser" / name, proof["browser"]))
    ink = checksum(reference / "font-inputs" / name)
    if screen_findings(screen, sha, ink, runtime):
        raise ValueError(f"Display defect: {char}")
    geometry, panels, decision = proof["geometry"], proof["panels"], proof["decision"]
    if (
        not all(item["sha256"] == sha for item in (proof, geometry, panels))
        or not (row["char"] == char == proof["char"])
        or geometry["font_sha256"] != ink
        or geometry["pixels"] != [0, 0]
        or geometry["ref"] != decision["norm"]["standard"]
        or panels["reference"] != row["reference"]
        or not (geometry["count"] == row["strokes"] == len(code))
        or panels["masks"] != digest(encode(screen["masks"]))
        or decision["issues"]
        or decision["norm"]["code"] != code
        or not decision["trajectory"]
        or decision["trajectory"] != row["trajectory"]
        or decision["points"] != len(code)
    ):
        raise ValueError(f"Inconsistent or incomplete evidence: {char}")
    result = dict(
        char=char,
        sha256=sha,
        original=ink,
        evidence=row["evidence"],
        browser=proof["browser"],
        decision=decision,
    )
    return encode(glyph) + b"\n", result


def publish(reference: Path, drawings: Path, audit: Path, dest: Path) -> dict:
    """Write a new local directory. No remote service is contacted."""
    summary = read(audit / "summary.json")
    rows = json.loads(verified(audit / "results.json", summary["results"]))
    if summary["inspector"] != inspector_id() or summary["references"] != verify_snapshot(
        reference
    ):
        raise ValueError("Reference data or inspection implementation changed. Run a new audit.")
    if summary["runtime"] != read(audit / "browser/runtime.json"):
        raise ValueError("Inconsistent browser runtime")
    inventory = read(reference / "input.json")
    require_complete(summary, inventory, rows)
    author = read(reference / "order-reference.json")["codes"]
    catalogue = {}
    conflicts = {}
    strokes = 0
    refs = Counter()
    with new_directory(dest) as out:
        progress = Progress(out, "publish", len(inventory))
        (out / "glyphs").mkdir()
        with (
            (out / "graphics.txt").open("wb") as volume,
            (out / "evidence.jsonl").open("wb") as evidence,
        ):
            for index, (char, meta) in enumerate(inventory.items(), 1):
                code = meta["official"] or author[char]
                row = rows[f"{ord(char):x}"]
                raw, decision = checked_drawing(
                    char, code, row, summary["runtime"], reference, drawings, audit
                )
                if meta["count"] != len(code):
                    conflicts[char] = dict(csv=meta["count"], used=len(code))
                decision["published"] = digest(raw)
                volume.write(raw)
                evidence.write(encode(decision) + b"\n")
                (out / "glyphs" / filename(char)).write_bytes(raw)
                strokes += len(code)
                refs[row["reference"] or "supplementary"] += 1
                catalogue[char] = dict(
                    seq=code,
                    reference=decision["decision"]["norm"]["standard"],
                    trajectory=row["trajectory"],
                    status="passed",
                )
                progress.report(index, char)
        if strokes != summary["strokes"]:
            raise ValueError("Stroke total changed")
        result = dict(
            glyphs=len(catalogue),
            strokes=strokes,
            passed=len(catalogue),
            graphics=checksum(out / "graphics.txt"),
            conflicts=conflicts,
            references=summary["references"],
            inspector=summary["inspector"],
            audit=checksum(audit / "summary.json"),
            sources=dict(refs),
        )
        write(out / "catalogue.json", catalogue)
        write(out / "summary.json", result)
        shutil.copyfile(Path(__file__).with_name("viewer.html"), out / "index.html")
        progress.path.unlink()
        snapshot(out)
    return result


def check(volume: Path) -> dict:
    """Check an existing copy offline. This never issues a new verdict."""
    verify_snapshot(volume)
    summary = read(volume / "summary.json")
    keys = read(volume / "catalogue.json")
    if summary["graphics"] != checksum(volume / "graphics.txt"):
        raise ValueError("Volume digest mismatch")
    if len(keys) != summary["glyphs"] or len(keys) != summary["passed"]:
        raise ValueError("Unexpected catalogue length")
    strokes = 0
    with (
        (volume / "graphics.txt").open("rb") as book,
        (volume / "evidence.jsonl").open("rb") as proofs,
    ):
        for char, raw, data in zip(keys, book, proofs, strict=True):
            row = keys[char]
            glyph, proof = json.loads(raw), json.loads(data)
            code = row["seq"]
            check_glyph(glyph, char, len(code))
            decision = proof["decision"]
            if (
                proof["char"] != char
                or proof["published"] != digest(raw)
                or (volume / "glyphs" / filename(char)).read_bytes() != raw
                or row["status"] != "passed"
                or decision["issues"]
                or decision["norm"]["code"] != code
                or decision["norm"]["standard"] != row["reference"]
                or decision["points"] != len(code)
                or decision["trajectory"] != row["trajectory"]
            ):
                raise ValueError(f"Inconsistent volume: {char}")
            strokes += len(code)
    if strokes != summary["strokes"]:
        raise ValueError("Unexpected stroke count")
    return summary
