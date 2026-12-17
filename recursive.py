"""Use only earlier, machine-accepted outputs inside the held-out set."""

import argparse
import hashlib
import json
import shutil
from pathlib import Path

import pi_review
from engine.admission import production_seeds, vetoes, donor_holds
from generate import effective_verdict, generate, package, retry


def read(p):
    return json.loads(p.read_text())


def save(p, obj):
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False))
    tmp.replace(p)


def screen(out, additions, mode, model, jobs, kaishu=False):
    results = pi_review.review(
        out, "".join(additions), model=model, jobs=jobs, kaishu=kaishu
    )
    if results.keys() != additions.keys():
        raise RuntimeError(
            "Pi review incomplete. Retry the same command to resume before promotion."
        )
    admitted = {}
    for k, record in additions.items():
        r = results[k]
        allowed = [i for i, v in enumerate(r["verdicts"], 1) if v == "ok"]
        if r["verdict"] != "pass":
            allowed = []
        record.update(pi_verdict=r["verdict"], allowed_slots=allowed)
        if allowed and len(allowed) == len(r["verdicts"]):
            admitted[k] = record
    return admitted


def run(
    chars,
    out,
    workers,
    width,
    mode=None,
    model=pi_review.MODEL,
    jobs=1,
    excluded=None,
    kaishu=False,
    quad=False,
):
    out.mkdir(parents=True, exist_ok=True)
    for folder in ("glyphs", "detail"):
        (out / folder).mkdir(exist_ok=True)
    config = dict(
        chars=chars, width=width, outline_gate=9, admission="machine+whole-pi-v1"
    )
    held = donor_holds()
    if quad or mode:
        config["donor_holds"] = sorted(held)
    if excluded and excluded != chars:
        config["excluded"] = excluded
    excluded = excluded or chars
    if quad:
        if mode:
            raise ValueError("select one promotion policy")
        excluded = ""
        veto = vetoes()
        seeds = production_seeds(Path("data"), veto)
        config.update(
            admission="production-quad-v2",
            seeds={k: r[1] for k, r in seeds.items()},
            veto_hash=hashlib.sha256(
                json.dumps(veto, sort_keys=True).encode()
            ).hexdigest(),
        )
    if mode:
        if mode not in ("whole", "parts"):
            raise ValueError("unknown review policy")
        config.update(
            pi_review=mode,
            model=model,
            skill=hashlib.sha256(pi_review.SKILL.read_bytes()).hexdigest(),
            renderer=hashlib.sha256(pi_review.RENDER.read_bytes()).hexdigest(),
        )
    if kaishu:
        if not mode:
            raise ValueError("--kaishu requires --pi-review whole or parts")
        config.update(
            kaishu=hashlib.sha256(pi_review.GRAPHICS.read_bytes()).hexdigest(),
            ref_prompt=hashlib.sha256(pi_review.REF_PROMPT.read_bytes()).hexdigest(),
            ref_renderer=hashlib.sha256(pi_review.REF_RENDER.read_bytes()).hexdigest(),
        )
    if (out / "plan.json").exists():
        if read(out / "plan.json") != config:
            raise ValueError("Run plan changed, choose a new output directory")
    elif list((out / "glyphs").iterdir()):
        raise ValueError("choose a new output directory")
    save(out / "plan.json", config)
    if quad:
        save(out / "quad-veto.json", veto)
    pool = {}
    lineage = {}
    for rnd, start in enumerate(range(0, len(chars), width), 1):
        batch = chars[start : start + width]
        dest = out / f"round{rnd:02d}"
        snapshot = out / f"pool{rnd:02d}.json"
        if snapshot.exists() and read(snapshot) != pool:
            raise ValueError("Prior pool changed, choose a new output directory")
        save(snapshot, pool)
        if not (dest / "done.json").exists():
            if dest.exists():
                dest.rename(
                    dest.with_name(
                        dest.name
                        + ".interrupted."
                        + str(len(list(out.glob("*.interrupted.*"))))
                    )
                )
            print("round", rnd, len(batch), "pool", len(pool), flush=True)
            generate(batch, dest, workers, excluded, pool=snapshot)
            for local in (False, True):
                retry(batch, dest, workers, local, excluded, snapshot)
            save(dest / "done.json", dict(batch=batch))
        additions = {}
        for k in batch:
            q = dest / "detail" / f"{k}-qa.json"
            if not q.exists():
                diagnostic = dest / "detail" / f"{k}.json"
                if diagnostic.exists():
                    shutil.copyfile(diagnostic, out / "detail" / diagnostic.name)
                lineage[k] = dict(round=rnd, parents=[], failed=True)
                continue
            qa = read(q)
            v = effective_verdict(k, qa)
            d = read(dest / "detail" / f"{k}.json")
            parents = sorted(
                {
                    m["char"]
                    for m in d["matches"]
                    if m["char"] in (pool if quad else excluded)
                }
            )
            if not set(parents) <= pool.keys():
                raise ValueError("invalid donor " + k)
            for match in d["matches"]:
                parent = pool.get(match["char"])
                if quad and match["char"] != "骨架":
                    expected = (
                        parent["sha256"] if parent else config["seeds"][match["char"]]
                    )
                    if match["char"] == k or match["approval"]["sha256"] != expected:
                        raise ValueError("invalid production template " + k)
                if parent and "allowed_slots" in parent:
                    start = match["source"]
                    if not set(range(start, start + match["count"])).issubset(
                        parent["allowed_slots"]
                    ):
                        raise ValueError("unapproved template stroke for " + k)
            depth = 1 + max((pool[x]["depth"] for x in parents), default=0)
            for name in [
                f"glyphs/{k}.json",
                f"detail/{k}.json",
                f"detail/{k}-check.json",
                f"detail/{k}-qa.json",
            ]:
                shutil.copyfile(dest / name, out / name)
            record = dict(
                round=rnd,
                parents=parents,
                depth=depth,
                sha256=hashlib.sha256(
                    (out / "glyphs" / f"{k}.json").read_bytes()
                ).hexdigest(),
            )
            lineage[k] = record
            if (
                v["verdict"] == "machine_pass"
                and not v["blocking"]
                and not qa["ownership_checks"]
            ):
                if quad:
                    h = record["sha256"]
                    if h != v["glyph_sha256"] or qa["quad_checks"]["issues"]:
                        raise ValueError("inconsistent QA " + k)
                    if h in veto.get(k, {}):
                        record["veto"] = veto[k][h]
                    elif k in held:
                        record["veto"] = "needs_repair"
                    elif k not in seeds:
                        additions[k] = dict(
                            record, machine="machine_pass", quad="pass", qa_sha256=h
                        )
                if mode and k not in held:
                    additions[k] = dict(record, machine="machine_pass")
        if mode and additions:
            additions = screen(out, additions, mode, model, jobs, kaishu)
        pool.update(additions)
        save(out / "lineage.json", lineage)
        save(out / "pool.json", pool)
        print("added", len(additions), "cumulative", len(pool), flush=True)
    package(chars, out, lineage, self_only=quad)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("-j", type=int, default=6)
    parser.add_argument("--width", type=int, default=500)
    parser.add_argument(
        "--pi-review",
        choices=["whole", "parts"],
        help="require whole-glyph Pi approval before promotion (parts is a compatibility alias)",
    )
    parser.add_argument("--pi-model", default=pi_review.MODEL)
    parser.add_argument("--pi-jobs", type=int, choices=range(1, 5), default=1)
    parser.add_argument(
        "--chars", help="run a subset while withholding all Tier 1 references"
    )
    parser.add_argument(
        "--kaishu",
        action="store_true",
        help="include Make Me a Hanzi reference sheets in Pi review",
    )
    parser.add_argument(
        "--quad",
        action="store_true",
        help="production seed pool and machine + quad promotion",
    )
    args = parser.parse_args()
    if not args.out.isidentifier() or not 1 <= args.j <= 8 or args.width < 1:
        parser.error("invalid arguments")
    cs = "".join(
        k
        for k, v in read(Path("data/catalog.json"))["characters"].items()
        if v["tier"] == 1
    )
    assert len(cs) == 3500
    batch = "".join(dict.fromkeys(args.chars or cs))
    if not set(batch) <= set(cs):
        parser.error("expected Tier 1 characters")
    run(
        batch,
        Path("build") / args.out,
        args.j,
        args.width,
        args.pi_review,
        args.pi_model,
        args.pi_jobs,
        cs,
        args.kaishu,
        args.quad,
    )
