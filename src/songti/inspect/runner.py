"""Cold inspection of saved glyphs. Generation is deliberately absent from this API."""

from __future__ import annotations

import json
import multiprocessing as mp
import subprocess
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.batch import Progress, check_glyph, code_id, select
from songti.files import checksum, digest, encode, filename, read, verified, verify_snapshot, write
from songti.inspect import resources
from songti.paths import validate_path

SCREEN = Path(__file__).with_name("screen.mjs")


@dataclass(frozen=True)
class Sample:
    """Neutral identity for one saved drawing. No label or choice metadata."""

    id: str
    char: str
    path: Path


def inspector_id() -> str:
    return code_id("inspect", "geometry.py", "paths.py", "files.py", "batch.py")


def measure_browser(samples: list[Sample], reference: Path, out: Path) -> dict:
    """Run a new Chromium session on the saved bytes. Never alter a submitted file."""
    progress = Progress(out, "browser", len(samples))
    with TemporaryDirectory(dir=out) as tmp:
        manifest = Path(tmp) / "manifest.json"
        write(manifest, [dict(id=s.id, char=s.char, path=str(s.path.resolve())) for s in samples])
        command = ["node", SCREEN, manifest, reference, out / "browser"]
        with subprocess.Popen(command, text=True, stdout=subprocess.PIPE, encoding="utf-8") as proc:
            for line in proc.stdout:
                event = json.loads(line)
                progress.report(event["done"], event["last"])
            if proc.wait():
                raise subprocess.CalledProcessError(proc.returncode, command)
    runtime = read(out / "browser/runtime.json")
    if runtime["version"] != checksum(SCREEN) or runtime["kai"] != checksum(
        reference / "external/kai/regular.ttf"
    ):
        raise ValueError("Browser and inspector version mismatch")
    return runtime


def screen_findings(screen: dict, sha: str, original: str, runtime: dict) -> list:
    if (
        screen["sha256"] != sha
        or screen["source"] != original
        or screen["font"] != runtime["kai"]
        or screen["version"] != runtime["version"]
    ):
        raise ValueError("Browser results do not belong to this version")
    if any(
        screen.get(mode, {}).get(item) != 0
        for mode in ("normal", "area")
        for item in ("loss", "added")
    ):
        return [dict(kind="网页尺寸缺墨或溢出", strokes=[])]
    return []


def inspect_one(work) -> tuple[str, dict]:
    from songti.inspect import bulk_quad, independent, kage_check, witness

    sample, out, runtime, expected = work
    k = sample.char
    payload = verified(sample.path, expected)
    glyph = json.loads(payload)
    primary = independent.inspect(k, sample.path)
    if primary["sha256"] != expected:
        raise ValueError(f"Input changed during measurement: {k}")
    browser_path = out / "browser" / (sample.id + ".json")
    browser_raw = browser_path.read_bytes()
    screen = json.loads(browser_raw)
    browser_issues = screen_findings(screen, expected, primary["font_sha256"], runtime)
    if invalid := [
        issue for issue in primary["issues"] if issue[0] in {"无效笔缘", "空笔或缺中线"}
    ]:
        # Secondary topology tests require non-empty polygons. Keep the
        # primary failure and affected stroke instead of aborting the batch.
        issues = [dict(kind=kind, strokes=[slot]) for kind, slot, *_ in invalid]
        issues.extend(browser_issues)
        path = out / "evidence" / (sample.id + ".json")
        write(path, dict(char=k, sha256=expected, browser=digest(browser_raw), geometry=primary))
        return sample.id, dict(
            char=k,
            sha256=expected,
            evidence=checksum(path),
            trajectory=None,
            reference=None,
            strokes=primary["count"],
            issues=issues,
        )
    panels = bulk_quad.inspect(k, payload, encode(screen["masks"]))
    templates, codes = kage_check.data()
    motion = kage_check.measure(glyph, templates[k], codes[k])
    result = witness.inspect_evidence(k, glyph, primary, panels, motion)
    result["issues"].extend(browser_issues)
    evidence = dict(
        char=k,
        sha256=expected,
        browser=digest(browser_raw),
        geometry=primary,
        panels=panels,
        kage=motion,
        decision=result,
    )
    path = out / "evidence" / (sample.id + ".json")
    write(path, evidence)
    return sample.id, dict(
        char=k,
        sha256=expected,
        evidence=checksum(path),
        trajectory=result["trajectory"],
        reference=panels["reference"],
        strokes=primary["count"],
        issues=result["issues"],
    )


def preflight(sample: Sample, count: int) -> tuple[str | None, str | None]:
    if not sample.path.is_file():
        return None, "无成稿"
    raw = sample.path.read_bytes()
    try:
        glyph = json.loads(raw)
        check_glyph(glyph, sample.char, count)
        for path in glyph["strokes"]:
            validate_path(path)
    except (ValueError, TypeError, OverflowError) as error:
        return digest(raw), str(error)
    return digest(raw), None


def inspect_samples(samples: list[Sample], reference: Path, out: Path, jobs: int) -> dict:
    """Inspect any set, including multiple drawings of the same character."""
    if not samples or jobs < 1:
        raise ValueError("Supply at least one sample and a positive worker count")
    ids = [s.id for s in samples]
    if len(set(ids)) != len(ids) or any(
        not key or any(c not in "0123456789abcdef" for c in key) for key in ids
    ):
        raise ValueError("Invalid or duplicate sample ID")
    out.mkdir(parents=True)
    version = inspector_id()
    sources = verify_snapshot(reference)
    table = read(reference / "input.json")
    external = read(reference / "order-reference.json")["codes"]
    records = {}
    pending = []
    hashes = {}
    for sample in samples:
        code = table[sample.char]["official"] or external[sample.char]
        sha, error = preflight(sample, len(code))
        if error:
            records[sample.id] = dict(
                char=sample.char,
                sha256=sha,
                strokes=0,
                reference=None,
                trajectory=None,
                issues=[dict(kind=error, strokes=[])],
            )
        else:
            pending.append(sample)
            hashes[sample.id] = sha
    runtime = None
    if pending:
        runtime = measure_browser(pending, reference, out)
        progress = Progress(out, "inspect", len(pending))
        work = ((s, out, runtime, hashes[s.id]) for s in pending)
        with ProcessPoolExecutor(
            max_workers=min(jobs, len(pending)),
            mp_context=mp.get_context("spawn"),
            initializer=resources.configure,
            initargs=(reference,),
        ) as pool:
            warnings = 0
            for index, (key, record) in enumerate(pool.map(inspect_one, work, chunksize=8), 1):
                records[key] = record
                warnings += bool(record["issues"])
                progress.report(index, record["char"], flagged=warnings)
    if version != inspector_id() or sources != verify_snapshot(reference):
        raise ValueError("Inspector or reference pack changed during inspection")
    rows = {s.id: records[s.id] for s in samples}
    flagged = [r["char"] for r in rows.values() if r["issues"]]
    issues = Counter(kind for r in rows.values() for kind in {e["kind"] for e in r["issues"]})
    summary = dict(
        total=len(rows),
        passed=len(rows) - len(flagged),
        flagged=len(flagged),
        strokes=sum(r["strokes"] for r in rows.values()),
        issues=dict(sorted(issues.items())),
        review="".join(flagged),
    )
    write(out / "results.json", rows)
    write(
        out / "summary.json",
        dict(
            summary,
            inspector=version,
            references=sources,
            runtime=runtime,
            results=checksum(out / "results.json"),
        ),
    )
    return summary


def audit(reference: Path, drawings: Path, out: Path, *, chars: str | None, jobs: int) -> dict:
    table = read(reference / "input.json")
    samples = [
        Sample(f"{ord(c):x}", c, drawings / "glyphs" / filename(c)) for c in select(table, chars)
    ]
    return inspect_samples(samples, reference, out, jobs)
