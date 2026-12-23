"""Generate independent, reviewable candidates. Never writes to data/."""

import argparse
import concurrent.futures
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
os.chdir(root)


def effective_verdict(k, qa, glyph=None):
    # Keep raw benchmark measurements intact. Only block the reviewed version.
    v = qa["verdict"]
    from engine.rejected_layout import ledger, conflicts, geometry
    history = ledger().get(k)
    if not history or (v["glyph_sha256"] not in history and not (
        glyph and conflicts(history, geometry(glyph["strokes"]))
    )):
        return v
    return dict(
        v,
        verdict="needs_review",
        blocking=[*v["blocking"], "人工确认此版有误"],
        requires_review=True,
    )


def load_detail(out, k):
    return json.loads((out / "detail" / f"{k}.json").read_text())


def package(chars, out, lineage=None, *, self_only=False):
    rows = []
    failures = []
    for k in chars:
        file = out / "detail" / f"{k}-qa.json"
        if not file.exists():
            failures.append(k)
            continue

        def load(f):
            return json.loads(f.read_text())

        g = load(out / "glyphs" / f"{k}.json")
        d = load(out / "detail" / f"{k}.json")
        q = load(file)
        if any(
            m["char"] == k
            or (
                m["char"] in chars
                and not self_only
                and (not lineage or m["char"] not in lineage[k]["parents"])
            )
            for m in d["matches"]
        ):
            raise ValueError("template leakage " + k)
        if any(row.get("donor") == k for row in q.get("shape_checks", [])):
            raise ValueError("self shape comparison " + k)
        v = effective_verdict(k, q, g)
        m = q["metrics"]
        n = q["node"]
        state = (
            "bad"
            if v["blocking"]
            else "ok"
            if v["verdict"] == "machine_pass"
            else "warn"
        )
        node = [n["missing_px"], n["overflow_px"]]
        rows.append(
            dict(
                g=g,
                d=d,
                v=v,
                m=m,
                raw=load(root / "data/font-inputs" / f"{ord(k):x}.json")["path"],
                patches=len(q["patches"]),
                state=state,
                mismatch=max(node) > 3,
                node=node,
            )
        )

    def dump(o):
        return json.dumps(o, ensure_ascii=False, separators=(",", ":"))

    summary = dict(
        engine="transfer",
        targets=chars,
        blocked="".join(r["g"]["char"] for r in rows if r["state"] == "bad"),
        node_over_limit="".join(r["g"]["char"] for r in rows if r["mismatch"]),
        outline_review="".join(
            k
            for k in failures
            if (out / "detail" / f"{k}.json").exists()
            and not load_detail(out, k).get("outline_gate", {}).get("passed", True)
        ),
        failed=failures,
        counts={s: sum(r["state"] == s for r in rows) for s in ("ok", "warn", "bad")},
        strokes=sum(len(r["g"]["strokes"]) for r in rows),
    )
    from engine.outline_report import report

    plan = (
        json.loads((out / "plan.json").read_text())
        if (out / "plan.json").exists()
        else {}
    )
    report(out, chars, "" if self_only else plan.get("excluded", chars))
    (out / "summary.json").write_text(dump(summary))
    (out / "graphics.txt").write_text("".join(dump(r["g"]) + "\n" for r in rows))
    if rows:
        (out / "index.html").write_text(
            Path("engine/gallery.html")
            .read_text()
            .replace("DATA_HERE", dump(rows))
            .replace("FAILED_HERE", "".join(failures))
        )
    print(out, summary["counts"], "failed", len(failures), flush=True)
    return failures


def verify_batch(out, batch, cmd, env, log):
    """Each attempt gets a fresh browser. Never synthesize a passing verdict."""
    from engine.admission import digest

    pending = batch
    detail = out / "detail"
    for attempt in range(1, 4):
        print("QA", attempt, pending, file=log, flush=True)
        proc = subprocess.run(cmd + [pending], env=env, stdout=log, stderr=log)
        pending = "".join(k for k in pending if not (detail / f"{k}-qa.json").exists())
        if not pending:
            return
        print("QA incomplete", proc.returncode, pending, file=log, flush=True)
    for k in pending:
        failure = dict(char=k, attempts=attempt, exit_code=proc.returncode,
                       error="验收未生成结果", log=Path(log.name).name,
                       glyph_sha256=digest((out / "glyphs" / f"{k}.json").read_bytes()))
        (detail / f"{k}-qa-error.json").write_text(json.dumps(failure, ensure_ascii=False))


def generate(chars, out, workers, excluded, previous=None, local=False, pool=None, *, strict=False, frozen=None):
    for sub in ["detail", "glyphs"]:
        (out / sub).mkdir(parents=True)
    if frozen is not None and (previous or excluded or pool or not all(
        (frozen / f).is_file() for f in ("stroke-bank.npz", "outline-bank.npz")
    )):
        raise ValueError("incomplete or incompatible frozen bank")
    bank = (frozen or previous or out) / "stroke-bank.npz"
    if frozen is None and (previous is None or not bank.exists()):
        subprocess.run(
            [sys.executable, "engine/shape_guard.py", str(bank), excluded], check=True
        )
    outlines = (frozen or previous or out) / "outline-bank.npz"
    if frozen is None and (previous is None or not outlines.exists()):
        subprocess.run(
            [
                sys.executable,
                "engine/outline_bank.py",
                str(outlines),
                excluded,
                chars,
                str(pool or ""),
            ],
            check=True,
        )
    env = dict(
        os.environ,
        SHAPE_BANK=str(bank),
        OUTLINE_BANK=str(outlines),
        TARGETS=excluded,
        ACTIVE_TARGETS=chars,
        PROMOTED_POOL=str(pool or ""),
        OUTPUT=str(out),
        LOCAL_RETRY="1" if local else "",
        RETRY_FROM=str(previous or ""),
    )

    def worker(n):
        batch = chars[n::workers]
        for phase, cmd in [
            ("split", [sys.executable, "engine/split.py"] + (["--strict"] if strict else [])),
            ("final", ["node", "engine/finalize.mjs"]),
            ("qa", ["node", "engine/verify.mjs"]),
            ("ownership", [sys.executable, "engine/audit.py", str(out)]),
        ]:
            with (out / f"{phase}-{n}.log").open("w") as log:
                if phase == "qa":
                    verify_batch(out, batch, cmd, env, log)
                    continue
                subprocess.run(
                    cmd + [batch], env=env, stdout=log, stderr=log, check=True
                )

            if phase == "split":
                batch = "".join(
                    k
                    for k in batch
                    if (out / "glyphs" / f"{k}.json").exists()
                    and json.loads((out / "detail" / f"{k}.json").read_text())[
                        "outline_gate"
                    ]["passed"]
                )
                if not batch:
                    break

    with concurrent.futures.ThreadPoolExecutor(workers) as executor:
        list(executor.map(worker, range(min(len(chars), workers))))

    # Audit final serialized medians after ownership and pixel checks, before retries or promotion.
    from engine.quad_audit import audit_batch

    ready = "".join(k for k in chars if (out / "detail" / f"{k}-qa.json").exists())
    if ready:
        audit_batch(out, ready)


def local_retry_needed(out, k):
    path = out / "detail" / f"{k}.json"
    if not path.exists():
        return False
    info = json.loads(path.read_text())
    scores = [
        min(info["iou"][i - 1] for i in m["slots"])
        for m in info["matches"]
        if m["count"] > 1
    ]
    return bool(scores and min(scores) < 0.50 and max(scores) >= 0.80)


def retry(chars, out, workers, local=False, excluded=None, pool=None):
    def load(directory, k):
        qa = directory / "detail" / f"{k}-qa.json"
        return json.loads(qa.read_text()) if qa.exists() else None

    def is_blocked(directory, k, q):
        glyph = json.loads((directory / "glyphs" / f"{k}.json").read_text())
        return effective_verdict(k, q, glyph)["blocking"]

    blocked = "".join(
        k
        for k in chars
        if (q := load(out, k)) is None or is_blocked(out, k, q)
    )
    if not blocked:
        return
    if local:
        blocked = "".join(k for k in blocked if local_retry_needed(out, k))
        if not blocked:
            return
    other = out / ("local_retry" if local else "retry")
    generate(
        blocked,
        other,
        workers,
        chars if excluded is None else excluded,
        out,
        local,
        pool,
    )
    replaced = []
    for k in blocked:
        q = load(other, k)
        if not q or is_blocked(other, k, q):
            continue
        if max(q["node"]["missing_px"], q["node"]["overflow_px"]) > 3:
            continue
        d = json.loads((other / "detail" / f"{k}.json").read_text())
        if min(d["iou"]) < 0.50:
            continue
        for name in [
            f"glyphs/{k}.json",
            f"detail/{k}.json",
            f"detail/{k}-qa.json",
            f"detail/{k}-check.json",
        ]:
            original = out / name
            if original.exists():
                backup = out / "first" / name
                backup.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(original, backup)
            shutil.copyfile(other / name, original)
        replaced.append(k)
    (out / (other.name + ".json")).write_text(
        json.dumps(
            dict(attempted=blocked, replaced="".join(replaced)), ensure_ascii=False
        )
    )
    print("retry", len(blocked), "replaced", "".join(replaced))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("chars", help="Characters, @water or @blind")
    parser.add_argument("--out", default=None)
    parser.add_argument(
        "--blind",
        action="store_true",
        help="Withhold the whole input batch from historical templates",
    )
    parser.add_argument("-j", type=int, default=3)
    args = parser.parse_args()
    chars = (
        Path("fixtures/" + args.chars[1:] + ".txt").read_text().strip()
        if args.chars in ("@water", "@blind")
        else "".join(dict.fromkeys(args.chars))
    )
    if not chars or not all(
        k in json_catalog and Path(f"data/font-inputs/{ord(k):x}.json").exists()
        for k in chars
    ):
        parser.error("empty or unknown character")
    if args.out is None:
        from datetime import datetime

        args.out = (
            args.chars[1:]
            if args.chars in ("@water", "@blind")
            else datetime.now().strftime("batch_%Y%m%d_%H%M%S")
        )
    if not args.out.isidentifier() or not 1 <= args.j <= 8:
        parser.error("invalid output name or worker count")
    out = Path("build") / args.out
    if out.exists():
        parser.error("output already exists, choose another --out name")
    excluded = chars if args.blind or args.chars in ("@water", "@blind") else ""
    generate(chars, out, args.j, excluded)
    retry(chars, out, args.j, excluded=excluded)
    retry(chars, out, args.j, local=True, excluded=excluded)
    (out / "plan.json").write_text(
        json.dumps(
            dict(
                chars=chars, excluded=excluded, policy="batch" if excluded else "self"
            ),
            ensure_ascii=False,
        )
    )
    if package(chars, out, self_only=not excluded):
        sys.exit(1)


if __name__ == "__main__":
    json_catalog = json.loads(Path("data/catalog.json").read_text())["characters"]
    main()
