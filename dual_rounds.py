"""Continue a completed reference_rounds run with both stroke and glyph promotion."""
import argparse
import json
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from engine.admission import digest, read, vetoes
from engine.reference_pool import expand, inspect_candidate, load_candidate
from engine.rejected_layout import policies, repair_proof
from generate import generate, root
from reference_rounds import build_base, policy, read_bank, runtime, save, stamp


def evidence(seeds):
    """Freeze priority evidence even when the glyph bytes did not change."""
    rows = {}
    for k in seeds:
        code = f"{ord(k):x}.json"
        review = Path("data/reviews") / code
        if review.exists():
            bridge = Path("data/bridges") / ("wenjin-" + code)
            rows[k] = [digest(review.read_bytes()), digest(bridge.read_bytes()) if bridge.exists() else None]
    return digest(json.dumps(rows, sort_keys=True).encode())


def check_refresh(old, new, *, revised=False):
    """Keep ordinary refreshes strict. Gate revisions require explicit opt-in."""
    if not revised and old.get("kai") != new.get("kai"):
        raise ValueError("楷体参考补丁变化")
    if not revised and old.get("dimensions") != new.get("dimensions"):
        raise ValueError("五维规则变化")
    if old["rules"] != new["rules"] or old["seeds"].keys() - new["seeds"].keys():
        raise ValueError("驳回规则变化或原模板被移除")
    # policy() signs four data/driver inputs before the sorted Python modules.
    modules = sorted((root / "engine").glob("*.py"))
    allowed = {i for i, path in enumerate(modules, 4)
               if path.name in {"admission.py", "template_priority.py"}}
    if revised:
        modules += sorted((root / "engine").glob("*.mjs"))
        allowed.update({2, 3})
        allowed.update(i for i, path in enumerate(modules, 4) if path.name in {
            "outline_bank.py", "outline_gate.py", "pie_rules.py", "reference_pool.py",
            "outline_labels.mjs", "verify.mjs", "restore.mjs", "finalize.mjs"})
    baseline = old["inputs"]
    if revised:
        allowed.update(i for i, path in enumerate(modules, 4) if path.name in {
            "compound_geometry.py", "fold_rules.py", "ownership.py", "fold_contacts.py", "native_evidence.py", "segment_checks.py",
            "pie_audit.py", "spatial_retry.py", "split.py",
            "seam_review.py", "contour_model.py", "quad_audit.py", "audit.py", "shape_guard.py",
        })
        # The previous signed list predates the local compound check.
        if len(baseline) + 1 == len(new["inputs"]) and "kai" not in old:
            at = next(i for i, path in enumerate(modules, 4) if path.name == "compound_geometry.py")
            baseline = baseline[:at] + [None] + baseline[at:]
        # Round 7 signed the sorted module list before these two additions.
        # Align only this known transition. Other input hashes remain positional.
        if "kai" in old and len(baseline) + 2 == len(new["inputs"]):
            for i, path in enumerate(modules, 4):
                if path.name in {"pie_audit.py", "spatial_retry.py"}:
                    baseline = baseline[:i] + [None] + baseline[i:]
        # Permit only consecutive, known transfer revisions under explicit opt-in.
        transfer = next(i for i, path in enumerate(modules, 4) if path.name == "transfer.py")
        revisions = (
            "3603dcab708eee84377df6dfe070a1ef753cf9da5a47229eed9a187eb400f807",
            "6cdb8f44e954a797b82fe985b35208b2140816608ff39bed6f5875fd2f43276f",
            "5b11ccd5fbfa307f250c1e63aaecacb271401e326aac11bab38d195051e24507",
        )
        if (len(baseline) == len(new["inputs"]) > transfer and
                (baseline[transfer], new["inputs"][transfer]) in zip(revisions, revisions[1:])):
            allowed.add(transfer)
        geometry = sorted((root / "geometry").glob("*.mjs"))
        # Upgrade the playback check and its verdict version together.
        playback = {
            "stroke-review.mjs": (
                "b9f843d0d1b63c27734cfe72d6d19de5f18001f5e0187c7fec1ca65f96d5c6a0",
                "c5b38f43d484dacde8788ea41af7c5266a2d31fbd37c855b6f4d31d2fcbcd781",
            ),
            "acceptance-judgment.mjs": (
                "a2539f886fca04b72055efffedb3c7e1b13d4199864ba2dd9d71984a8063dd6a",
                "eefdc3ac787d96308921a83c82cca9eeda1bdee4d6a7ef6d207fa72b26179b08",
            ),
        }
        pair = {i: playback[path.name] for i, path in enumerate(geometry, 4 + len(modules))
                if path.name in playback}
        if len(pair) == 2 and all(i < min(len(baseline), len(new["inputs"])) and
                                  (baseline[i], new["inputs"][i]) == hashes for i, hashes in pair.items()):
            allowed.update(pair)
        allowed.add(4 + len(modules) + len(geometry))  # bench/stroke_summary.py
        allowed.update(i for i, path in enumerate(geometry, 4+len(modules))
                       if path.name == "stroke-landmarks.mjs")
    for i, (a, b) in enumerate(zip(baseline, new["inputs"], strict=True)):
        if a != b and i not in allowed:
            raise ValueError("模板准入和来源排序以外的引擎或数据变化")
    changed = sorted(k for k, h in new["seeds"].items() if old["seeds"].get(k) != h)
    if not changed and not revised:
        raise ValueError("没有生产模板变化")
    return changed


def collect(latest, states, seeds, rules, veto, pool, folder, rnd, *, prior=None, history=None):
    """Only completed, individually verified prior passes can be new donors."""
    additions = {}
    glyphs = folder / "glyphs"
    glyphs.mkdir(exist_ok=True)
    for k, (src, origin) in latest.items():
        if states[k] != "通过" or k in seeds or k in pool:
            continue
        cut, glyph, qa = load_candidate(src, k)
        if inspect_candidate(k, cut, glyph, qa, rules.get(k))[0] != "通过":
            raise ValueError("模板验收状态不一致 " + k)
        h = qa["verdict"]["glyph_sha256"]
        if h in veto.get(k, {}):
            continue
        # Imported outputs retain the donor hashes of their original run.
        inherited = prior is not None and origin < prior[0]
        original = prior[1] if inherited else seeds
        recursive = {}
        if inherited and history is not None:
            original, recursive = history.get(src, history[origin])
        parents = set()
        for match in cut["matches"]:
            c = match["char"]
            if c == "骨架":
                continue
            donors = recursive if inherited else pool
            expected = donors[c]["sha256"] if c in donors else original.get(c)
            if not expected or match["approval"]["sha256"] != expected:
                raise ValueError("迁移来源不属于前轮 " + k)
            if c in donors:
                parents.add(c)
        record = dict(round=rnd, source_round=origin, parents=sorted(parents),
                      machine="machine_pass", quad="pass", sha256=h, qa_sha256=h)
        if k in rules:
            proof = repair_proof(rules[k], glyph)
            if not proof:
                continue
            record["repair"] = proof
        raw = (src / "glyphs" / f"{k}.json").read_bytes()
        if digest(raw) != h:
            raise ValueError("模板版本变化 " + k)
        target = glyphs / f"{k}.json"
        if (folder / "selection.json").exists():
            if digest(target.read_bytes()) != h:
                raise ValueError("冻结模板变化 " + k)
        else:
            target.write_bytes(raw)
        additions[k] = record
    return additions


def index_donors(bank, folder, additions):
    # Reclassify the final serialized contours. No new votes in the reference bank.
    if not additions:
        return
    files = {k: str(folder / "glyphs" / f"{k}.json") for k in additions}
    index = json.loads(subprocess.check_output(
        ["node", "engine/outline_labels.mjs"],
        input=json.dumps(dict(files=files, targets="")).encode()))
    for k in additions:
        if k in bank["classes"] or len(index["vectors"][k]) != len(index["labels"][k]):
            raise ValueError("迁移索引冲突 " + k)
        bank["classes"][k] = index["labels"][k]
        bank["vectors"][k] = index["vectors"][k]


def batches(pending, folder, latest, rnd, workers, size):
    pool = folder / "pool.json"
    if set(read(pool)).intersection(pending):
        raise ValueError("待重跑字不能同时作为新增模板")
    for start in range(0, len(pending), size):
        keys = pending[start:start+size]
        dest = folder / f"batch{start//size+1:04d}"
        if not dest.exists():
            with TemporaryDirectory(dir=folder) as tmp:
                work = Path(tmp) / "work"
                # generate reuses both banks in previous when present.
                generate(keys, work, min(workers, len(keys)), "", previous=folder,
                         pool=pool, strict=True)
                for k in keys:
                    load_candidate(work, k)
                save(work / "done.json", {k: stamp(work, k) for k in keys})
                work.rename(dest)
        if read(dest / "done.json") != {k: stamp(dest, k) for k in keys}:
            raise ValueError("重跑批次变化 " + str(dest))
        for k in keys:
            latest[k] = dest, rnd
        print("round", rnd, start+len(keys), "/", len(pending), flush=True)


def lineage(source, plan):
    """Resolve signed parent plans back to the initial reference run."""
    chain = {source: plan}
    while "original_plan" in plan:
        parent = Path(plan["source"])
        if parent in chain or any(digest((parent / name).read_bytes()) != plan[key]
                                  for name, key in (("plan.json", "original_plan"),
                                                    ("results.json", "results"))):
            raise ValueError("前轮计划或结果变化")
        chain[parent] = plan = read(parent / "plan.json")
    return plan, chain


def round_owners(chain):
    """The first run of a round owns its frozen input banks, even after supplements."""
    owners = {}
    for directory in reversed(chain):
        end = read(directory / "summary.json")["round"]
        for i in range(len(owners)+1, end):
            owners[i] = directory
    return owners


def checkpoint(source, initial, chain=None):
    summary = read(source / "summary.json")
    if summary["status"] not in {"无新增样本", "无新增样本或模板", "达到轮次上限", "全部通过"}:
        raise ValueError("原递归尚未结束")
    folder = source / f"round{summary['round']:02d}"
    result = read(folder / "selection.json")
    file = folder / "outline-bank.npz"
    if digest(file.read_bytes()) != result["bank_sha256"]:
        raise ValueError("源轮廓库变化")
    rows = read(source / "results.json")
    if set(rows) != set(initial["chars"]) or {k: r["state"] for k, r in rows.items()} != result["states"]:
        raise ValueError("原递归结果尚未完整写入")
    latest = {}
    stamps = {}
    chain = chain or {source: initial}
    owners = round_owners(chain)
    supplements = {}
    successors = {}
    for directory, plan in chain.items():
        if "increment" not in plan:
            continue
        batch = plan["increment"]
        n = batch["round"]
        for k, signature in batch["stamps"].items():
            if k not in rows or n not in owners:
                raise ValueError("增量来源冲突 " + k)
            # The chain runs newest first. A later release must name the
            # exact signed predecessor before superseding its result.
            if k in supplements:
                if successors[k].get(k) != signature:
                    raise ValueError("增量来源冲突 " + k)
                successors[k] = batch.get("supersedes", {})
                continue
            successors[k] = batch.get("supersedes", {})
            supplements[k] = (directory / f"round{n:02d}" / "increment", n, signature)
    for k in initial["chars"]:
        src, n = Path(rows[k]["folder"]), rows[k]["round"]
        if k in supplements:
            folder, origin, expected = supplements[k]
            if (src, n) != (folder, origin) or rows[k]["state"] != "通过":
                raise ValueError("增量成稿来源或状态变化 " + k)
        elif n:
            if n not in owners or src.parent != owners[n] / f"round{n:02d}":
                raise ValueError("无效来源轮次 " + k)
            if src not in stamps:
                stamps[src] = read(src / "done.json")
            expected = stamps[src][k]
        else:
            expected = initial["inputs"][k]
        if stamp(src, k) != expected:
            raise ValueError("原递归产物变化 " + k)
        latest[k] = src, n
    return latest, result, read_bank(file), summary["round"]


def run(source, out, workers=4, size=72, limit=None, *, refresh=False, revised=False):
    refresh = refresh or revised
    source, out = source.resolve(), out.resolve()
    plan = read(source / "plan.json")
    initial, chain = lineage(source, plan)
    base = Path(initial["source"])
    if (workers < 1 or size < 1 or (limit is not None and limit < 0)
            or any(p == out or p in out.parents for p in (source, base, root / "data"))):
        raise ValueError("请检查输出目录、轮数或并发参数")
    with runtime(base):
        current = policy()
        changes = check_refresh(plan["policy"], current, revised=revised) if refresh else []
        if not refresh and current != plan["policy"]:
            raise ValueError("引擎、审核规则或生产模板已变化")
        latest, result, bank, start = checkpoint(source, initial, chain)
        owners = round_owners(chain)
        history = {0: (initial["policy"]["seeds"], {})}
        for src, n in latest.values():
            if n in history:
                continue
            owner = chain[owners[n]]
            donors = read(owners[n] / f"round{n:02d}" / "pool.json") if "original_plan" in owner else {}
            if any(v["round"] > n or v["source_round"] >= n for v in donors.values()):
                raise ValueError("模板来自未完成轮次")
            history[n] = owner["policy"]["seeds"], donors
        # Incremental corrections can be generated against the most recent
        # completed pool, including earlier increments of the same round.
        for directory, release in chain.items():
            inc = release.get("increment", {})
            if "donor_pool" not in inc:
                continue
            src = directory / f"round{inc['round']:02d}" / "increment"
            parent = Path(release["source"])
            pool_file = parent / f"round{inc['round']+1:02d}" / "pool.json"
            if digest(pool_file.read_bytes()) != inc["donor_pool"]:
                raise ValueError("增量迁移来源变化")
            history[src] = chain[parent]["policy"]["seeds"], read(pool_file)
        shape = next(d / "stroke-bank.npz" for d in chain if (d / "banks.json").exists())
        if digest(shape.read_bytes()) != read(shape.parent / "banks.json")[shape.name]:
            raise ValueError("源笔形库变化")
        out.mkdir(parents=True, exist_ok=True)
        config = dict(source=str(source), batch_size=size, policy=current, refreshed=changes,
                      source_evidence=evidence(current["seeds"]),
                      original_plan=digest((source / "plan.json").read_bytes()),
                      script=digest(Path(__file__).read_bytes()),
                      results=digest((source / "results.json").read_bytes()),
                      bank=result["bank_sha256"])
        if revised:
            config["revision"] = "spatial-recovery-and-contour-qa"
        if (out / "plan.json").exists():
            if read(out / "plan.json") != config:
                raise ValueError("续跑配置变化，请使用新目录")
        elif any(out.iterdir()):
            raise ValueError("输出目录已占用")
        else:
            save(out / "plan.json", config)
        if refresh:
            bank = build_base(out, initial["chars"])
            shape = out / "stroke-bank.npz"
        pool, rules, veto = {}, policies(), vetoes()
        rnd = start
        while True:
            folder = out / f"round{rnd:02d}"
            folder.mkdir(exist_ok=True)
            stage = folder / "selection.json"
            file = folder / "outline-bank.npz"
            if policy() != config["policy"] or evidence(current["seeds"]) != config["source_evidence"]:
                raise ValueError("审核规则或模板变化")
            if stage.exists():
                result = read(stage)
                if digest(file.read_bytes()) != result["bank_sha256"]:
                    raise ValueError("冻结轮廓库变化")
                bank = read_bank(file)
            else:
                if rnd != start or refresh:
                    states = result["states"]
                    result = expand(bank, latest, rules, rnd)
                    if rnd == start and result["states"] != states:
                        raise ValueError("已验收结果发生变化")
                result.pop("bank_sha256", None)
            additions = collect(latest, result["states"], config["policy"]["seeds"],
                                rules, veto, pool, folder, rnd, prior=(start, plan["policy"]["seeds"]), history=history)
            for k in pool:
                target = folder / "glyphs" / f"{k}.json"
                prior = out / f"round{rnd-1:02d}" / "glyphs" / target.name
                if digest(prior.read_bytes()) != pool[k]["sha256"]:
                    raise ValueError("前轮模板变化 " + k)
                if not target.exists():
                    shutil.copyfile(prior, target)
                if digest(target.read_bytes()) != pool[k]["sha256"]:
                    raise ValueError("冻结模板变化 " + k)
            pool.update(additions)
            if stage.exists():
                if read(folder / "pool.json") != pool or read(folder / "quad-veto.json") != veto:
                    raise ValueError("冻结模板清单变化")
            else:
                indexed = {}
                if rnd == start and not refresh and "original_plan" in plan:
                    indexed = read(source / f"round{start:02d}" / "pool.json")
                    if any(pool[k]["sha256"] != v["sha256"] for k, v in indexed.items()):
                        raise ValueError("前轮模板变化")
                index_donors(bank, folder, {k:v for k,v in additions.items() if k not in indexed})
                save(folder / "pool.json", pool)
                save(folder / "quad-veto.json", veto)
                np.savez_compressed(file, meta=json.dumps(bank, ensure_ascii=False, allow_nan=False))
                result["bank_sha256"] = digest(file.read_bytes())
                save(stage, result)
            pending = "".join(k for k in latest if result["states"][k] != "通过")
            status = ("全部通过" if not pending else
                      "无新增样本或模板" if not additions and not result["added"] and not (refresh and rnd == start) else
                      "达到轮次上限" if limit is not None and rnd-start >= limit else "重跑中")
            summary = dict(round=rnd, status=status, counts=result["counts"], pending=len(pending),
                           new_templates=len(additions), recursive_templates=len(pool),
                           new_references=len(result["added"]), references=len(bank["labels"]))
            save(out / "results.json", {k: dict(folder=str(f), round=n, state=result["states"][k])
                                        for k, (f, n) in latest.items()})
            save(out / "references.json", bank.get("promotions", []))
            save(out / "summary.json", summary)
            print(summary, flush=True)
            if status != "重跑中":
                return summary
            if not (folder / shape.name).exists():
                (folder / shape.name).symlink_to(shape)
            if (folder / shape.name).resolve() != shape.resolve():
                raise ValueError("冻结笔形库路径变化")
            batches(pending, folder, latest, rnd, workers, size)
            rnd += 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--refresh-templates", action="store_true",
                        help="rebuild banks for added or replaced production templates")
    parser.add_argument("--revised-gates", action="store_true",
                        help="rebuild from a completed pre-revision checkpoint with updated gates and QA")
    parser.add_argument("--max-rounds", type=int)
    parser.add_argument("--batch-size", type=int, default=72)
    parser.add_argument("-j", type=int, default=4)
    args = parser.parse_args()
    run(args.source, args.out, args.j, args.batch_size, args.max_rounds, refresh=args.refresh_templates, revised=args.revised_gates)
