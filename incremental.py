"""Publish a verified batch on top of a completed dual-round checkpoint.

Use the same frozen inputs as the replay. No splitting or recursive round is run.
The output is a new source for dual_rounds.py, never an edit of its parent.
"""

import argparse
import os
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

from admission_bank import freeze, rebuild, reserve
from dual_rounds import (
    checkpoint,
    collect,
    evidence,
    index_donors,
    lineage,
    round_owners,
)
from engine.admission import digest, read, vetoes
from engine.quad_audit import audit_batch
from engine.reference_pool import expand, inspect_candidate, load_candidate
from engine.rejected_layout import policies
from reference_rounds import policy, root, runtime, save, stamp


def check_policy(old, current, revised):
    # Retain the bank only when the classification, admission rules and original
    # donors are unchanged. Replay on the actual paths under the current checks.
    if revised:
        old = dict(old, inputs=list(old["inputs"]))
        for i, path in enumerate(sorted((root / "engine").glob("*.py")), 4):
            if path.name in {"split.py", "seam_review.py", "audit.py"}:
                old["inputs"][i] = current["inputs"][i]
    if old != current:
        raise ValueError("引擎、模板或参考库规则变化，无法沿用冻结库")


def ready(folder, k, rules, veto):
    cut, glyph, qa = load_candidate(folder, k)
    state, _ = inspect_candidate(k, cut, glyph, qa, rules.get(k))
    if state != "通过":
        return False
    verdict = qa["verdict"]
    return not (
        verdict["glyph_sha256"] in veto.get(k, {})
        or verdict.get("requires_review")
        or verdict["suspect_strokes"]
        or verdict["stroke_checks"]
        or verdict["reasons"]
    )


def stage(candidates, dest, chars, states, rules, veto, *, replace=False):
    """Copy only already verified passes. Never edit or synthesize a verdict."""
    for sub in ("detail", "glyphs"):
        (dest / sub).mkdir(parents=True)
    if isinstance(candidates, Path):
        candidates = {
            p.stem: candidates for p in (candidates / "glyphs").glob("?.json")
        }
    keys = chars or "".join(sorted(candidates))
    if not keys or len(set(keys)) != len(keys) or set(keys) - states.keys():
        raise ValueError("增量字表为空、重复或超出范围")
    accepted = {}
    for k in keys:
        if k not in candidates:
            raise ValueError("候选目录缺少成稿 " + k)
        src = candidates[k]
        if (not replace and states[k] == "通过") or not ready(src, k, rules, veto):
            if chars:
                raise ValueError("非待复核字或未通过完整验收 " + k)
            continue
        accepted[k] = stamp(src, k)
        for name in (f"detail/{k}.json", f"detail/{k}-check.json", f"glyphs/{k}.json"):
            shutil.copyfile(src / name, dest / name)
    if not accepted:
        raise ValueError("没有新增通过稿")
    return accepted


def recheck(dest, chars, frozen, rules, veto):
    # Start with no QA files. Verification may normally fix a median, but
    # an incremental admission must be byte-identical to the original pass.
    before = {k: digest((dest / f"glyphs/{k}.json").read_bytes()) for k in chars}
    env = dict(
        os.environ,
        OUTPUT=str(dest),
        TARGETS="",
        OUTLINE_BANK=str(frozen / "outline-bank.npz"),
    )
    subprocess.run(["node", "engine/verify.mjs", chars], env=env, check=True)
    subprocess.run(
        [sys.executable, "engine/audit.py", str(dest), chars], env=env, check=True
    )
    audit_batch(dest, chars)
    for k in chars:
        if digest((dest / f"glyphs/{k}.json").read_bytes()) != before[k] or not ready(
            dest, k, rules, veto
        ):
            raise ValueError("成稿发生变化或复验未通过 " + k)


def extend_references(bank, delta, rules, rnd):
    # expand normally sees every glyph and rebuilds the on-demand hook list.
    # For a partial update retain all unrelated candidates, including their hashes.
    for row in bank.get("promotions", []):
        k = row["char"]
        if (
            k in delta
            and digest((delta[k][0] / f"glyphs/{k}.json").read_bytes())
            != row["glyph_sha256"]
        ):
            raise ValueError("需重建已采用旧版本的参考库 " + k)
    prior = [row for row in bank.get("recursive_hooks", []) if row[0] not in delta]
    result = expand(bank, delta, rules, rnd)
    if "recursive_hooks" in bank:
        bank["recursive_hooks"] = sorted(prior + bank["recursive_hooks"])
    if set(result["states"].values()) != {"通过"}:
        raise ValueError("入库时验收状态变化")
    return result


def discover(folders, chars):
    inputs = {}
    for folder in folders:
        for path in (folder / "glyphs").glob("?.json"):
            k = path.stem
            if chars and k not in chars:
                continue
            if k in inputs:
                raise ValueError("多个候选目录包含同一个字 " + k)
            inputs[k] = folder
    return inputs


def publish(
    source, candidates, out, chars="", *, revised=False, direct=False, replace=False
):
    source, out = source.resolve(), out.absolute()
    folders = [
        p.resolve()
        for p in (candidates if isinstance(candidates, list) else [candidates])
    ]
    if (
        out.exists()
        or out.is_symlink()
        or any(p in out.resolve().parents for p in (source, *folders, root / "data"))
    ):
        raise ValueError("请使用独立的新目录")
    if replace and not (direct and chars):
        raise ValueError("换稿必须显式指定字表")
    candidates = discover(folders, chars)
    parent = read(source / "plan.json")
    initial, chain = lineage(source, parent)
    base = Path(initial["source"])
    out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=out.parent) as tmp, runtime(base):
        work = Path(tmp) / "publish"
        current = policy()
        refresh = direct and current != parent["policy"]
        if refresh:
            for field in ("rules", "seeds", "kai"):
                if current[field] != parent["policy"][field]:
                    raise ValueError("模板、驳回记录或楷体补丁变化，需单独刷新")
        else:
            check_policy(parent["policy"], current, revised)
        seeds = current["seeds"]
        if evidence(seeds) != parent["source_evidence"]:
            raise ValueError("人工模板来源变化")
        latest, previous, bank, rnd = checkpoint(source, initial, chain)
        origin = rnd - 1
        original = round_owners(chain)[origin]
        frozen = original / f"round{origin:02d}"
        if (
            digest((frozen / "outline-bank.npz").read_bytes())
            != read(frozen / "selection.json")["bank_sha256"]
        ):
            raise ValueError("切分轮廓库变化")
        rules, veto = policies(), vetoes()
        prior = source / f"round{rnd:02d}"
        folder = work / prior.name
        folder.mkdir(parents=True)
        dest = work / frozen.name / "increment"
        states = previous["states"].copy()
        inputs = stage(candidates, dest, chars, states, rules, veto, replace=replace)
        keys = "".join(inputs)
        if not direct and any(latest[k][1] != origin for k in keys):
            raise ValueError("增量稿与待复核轮次不符")
        pool = read(prior / "pool.json")
        if read(prior / "quad-veto.json") != veto:
            raise ValueError("人工驳回规则变化")
        replaced = {}
        result_only = {}
        for k in keys:
            # Fixed donors and published results have independent versions.
            # collect() skips fixed donors, so verify their candidate lineage here.
            if k in seeds:
                if k in pool:
                    raise ValueError("固定模板与递归模板冲突 " + k)
                if direct:
                    for match in read(dest / f"detail/{k}.json")["matches"]:
                        donor = match["char"]
                        if donor == "骨架":
                            continue
                        expected = pool[donor]["sha256"] if donor in pool else seeds.get(donor)
                        if not expected or match["approval"]["sha256"] != expected:
                            raise ValueError("迁移来源不属于前轮 " + k)
                if states[k] == "通过":
                    if not replace:
                        raise ValueError("换稿必须显式指定字表 " + k)
                    old = digest((latest[k][0] / f"glyphs/{k}.json").read_bytes())
                    if digest((dest / f"glyphs/{k}.json").read_bytes()) == old:
                        raise ValueError("成稿已入库 " + k)
                    result_only[k] = old
                continue
            if states[k] == "通过":
                if not replace or k not in pool:
                    raise ValueError("仅允许显式替换递归稿 " + k)
                old = pool[k]["sha256"]
                if (
                    digest((prior / f"glyphs/{k}.json").read_bytes()) != old
                    or digest((latest[k][0] / f"glyphs/{k}.json").read_bytes()) != old
                ):
                    raise ValueError("旧模板与正式结果不一致 " + k)
                if digest((dest / f"glyphs/{k}.json").read_bytes()) == old:
                    raise ValueError("成稿已入库 " + k)
                replaced[k] = old
            elif k in pool:
                raise ValueError("待复核字已在模板池 " + k)
        # Do not revalidate against a changed engine's stale model or a
        # reference that contains the very version being replaced.
        previous_reserve = {
            r["char"] for r in bank.get("promotions", []) if r.get("kind") == "span"
        }
        refresh |= direct and any(
            r["char"] in inputs for r in bank.get("promotions", [])
        )
        verification = prior if direct else frozen
        if refresh:
            print("根据当前引擎重建双库索引", flush=True)
            bank = rebuild(
                work, initial["chars"], current, latest, states, inputs, rules, rnd
            )
            verification = Path(tmp) / "verify"
            freeze(bank, verification)
        if direct:
            print(f"独立复验 {keys}", flush=True)
        recheck(dest, keys, verification, rules, veto)
        delta = {k: (dest, origin) for k in keys}
        # Each candidate cites a signed, already completed donor version.
        donors = pool.copy() if direct else read(frozen / "pool.json")
        for k in replaced:
            del pool[k]
            for field in ("vectors", "classes"):
                bank[field].pop(k, None)
        additions = collect(
            delta,
            dict.fromkeys(keys, "通过"),
            seeds,
            rules,
            veto,
            pool,
            folder,
            rnd,
            prior=(rnd, seeds),
            history={
                origin: (
                    seeds if direct else chain[original]["policy"]["seeds"],
                    donors,
                )
            },
        )
        if set(additions) != set(keys) - seeds.keys():
            raise ValueError("新增模板与通过稿不一致")
        for k, record in pool.items():
            target = folder / f"glyphs/{k}.json"
            shutil.copyfile(prior / f"glyphs/{k}.json", target)
            if digest(target.read_bytes()) != record["sha256"]:
                raise ValueError("冻结模板变化 " + k)
        pool.update(additions)
        result = extend_references(bank, delta, rules, rnd)
        index_donors(bank, folder, pool if refresh else additions)
        if direct:
            # Use an independently qualified reserve for full primary classes.
            extra = dict(delta)
            if refresh:
                extra.update(
                    {
                        k: row
                        for k, row in latest.items()
                        if k not in delta and k in previous_reserve and k in pool
                    }
                )
            result["added"].extend(reserve(bank, extra, rules, rnd))
            result["total"] = len(bank["labels"])
        save(folder / "pool.json", pool)
        save(folder / "quad-veto.json", veto)
        bank_hash = freeze(bank, folder)
        states.update(result["states"])
        counts = Counter(states.values())
        result.update(states=states, counts=counts, bank_sha256=bank_hash)
        save(folder / "selection.json", result)
        save(work / "references.json", bank["promotions"])
        stamps = {k: stamp(dest, k) for k in keys}
        increment = {
            "round": origin,
            "inputs": inputs,
            "stamps": stamps,
            "templates": sorted(additions),
            "retained": sorted(set(keys) & seeds.keys()),
            "hooks": [r[:2] for r in bank.get("recursive_hooks", []) if r[0] in delta],
        }
        if direct:
            increment.update(
                donor_pool=digest((prior / "pool.json").read_bytes()),
                replaced=replaced,
                replaced_results_only=result_only,
                refreshed=refresh,
                supersedes={k: stamp(latest[k][0], k) for k in keys},
                references={
                    k: [r["slot"] for r in bank["promotions"] if r["char"] == k]
                    for k in keys
                },
            )
        save(dest / "done.json", stamps)
        plan = {
            "source": str(source),
            "policy": current,
            "source_evidence": parent["source_evidence"],
            "original_plan": digest((source / "plan.json").read_bytes()),
            "results": digest((source / "results.json").read_bytes()),
            "script": digest(Path(__file__).read_bytes()),
            "bank": previous["bank_sha256"],
            "increment": increment,
        }
        save(work / "plan.json", plan)
        latest.update({k: (out / dest.relative_to(work), origin) for k in keys})
        save(
            work / "results.json",
            {
                k: {"folder": str(f), "round": n, "state": states[k]}
                for k, (f, n) in latest.items()
            },
        )
        pending = len(states) - counts["通过"]
        summary = {
            "round": rnd,
            "status": "达到轮次上限" if pending else "全部通过",
            "counts": counts,
            "pending": pending,
            "incremental_passes": len(keys),
            "new_templates": len(additions),
            "recursive_templates": len(pool),
            "new_references": len(result["added"]),
            "references": len(bank["labels"]),
            "incremental_hooks": len(increment["hooks"]),
        }
        if direct:
            summary.update(
                new_templates=len(additions) - len(replaced),
                replaced_templates=len(replaced),
                replaced_results_only=len(result_only),
                new_references=sum(map(len, increment["references"].values())),
                admitted_references=increment["references"],
            )
        save(work / "summary.json", summary)
        if (
            policy() != current
            or evidence(seeds) != plan["source_evidence"]
            or any(stamp(candidates[k], k) != inputs[k] for k in keys)
        ):
            raise ValueError("审核规则、模板或候选在发布期间变化")
        work.rename(out)
        return summary


def activate(out, link):
    """Advance a local relative symlink only after checking the new snapshot."""
    out, link = out.resolve(), link.absolute()
    plan = read(out / "plan.json")
    initial, chain = lineage(out, plan)
    checkpoint(out, initial, chain)
    with TemporaryDirectory(dir=link.parent) as tmp:
        pointer = Path(tmp) / "current"
        pointer.symlink_to(os.path.relpath(out, link.parent), target_is_directory=True)
        if link.is_symlink():
            if link.resolve() not in (Path(plan["source"]), out):
                raise ValueError("当前版本已变化，不能覆盖 " + str(link))
        elif link.exists():
            raise ValueError("当前版本路径已占用")
        pointer.replace(link)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--candidates", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--chars", default="", help="default: all new verified passes")
    parser.add_argument("--revised-gates", action="store_true")
    parser.add_argument(
        "--current", type=Path, help="advance this symlink after verification"
    )
    args = parser.parse_args()
    print(
        publish(
            args.source,
            args.candidates,
            args.out,
            args.chars,
            revised=args.revised_gates,
        )
    )
    if args.current:
        activate(args.out, args.current)
