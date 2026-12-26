"""Stage a verified Tier 1 supplement for the existing website exporter.

The selection is a dated report. Later approvals in other groups do not
silently enter the requested set. No character ids participate in judging.
"""
import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
from shutil import copy2
import subprocess
import tempfile

from .artifacts import file_key
from .current import Inventory, digest, read, stamp
from .qualification import active_mode, qualify


def require(ok, why):
    if not ok:
        raise ValueError(why)


def hashfile(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def select(index, report, minimum=None):
    with report.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    counts = [(r["部首"], int(r["总字数"])) for r in rows]
    # With a size threshold, check both sides of the cutoff, including
    # every tie. Never infer the publication scope from already passed rows.
    if minimum is not None:
        require(minimum >= 1, "部首最少字数应为正数")
        ranked = [(radical, keys) for radical, keys in index.all_radicals if len(keys) >= minimum]
        require(all(int(r["还差"]) == 0 and int(r["总字数"]) == int(r["已通过"]) for r in rows),
                "指定范围存在未通过字")
    else:
        ranked = index.all_radicals[:len(rows)]
    require(counts == [(name, len(keys)) for name, keys in ranked],
            "统计快照与当前一级字归部不一致")
    groups = {r["部首"]: int(r["总字数"]) for r in rows if int(r["还差"]) == 0}
    target = {k: name for name, keys in ranked if name in groups for k in keys}
    require(groups and len(target) == sum(groups.values()), "选择为空或有重复字")
    return groups, target


def signed(index, target):
    base = index.base
    paths = index.candidates()
    marker = base/"witness-active.json"
    signature = hashfile(marker)
    active = read(marker)
    require(active_mode(base, active, stamp), "独立验收未激活")
    result = {}
    for k in target:
        f = paths[k]
        h = digest(f, stamp(f))
        ok, ready, _ = qualify(base, active["version"], k, file_key(k)+".json",
                               f, h, stamp, independent=True)
        require(ok and ready and k not in index.conflicts, f"{k} 最新稿尚未通过")
        data = f.read_bytes()
        require(hashlib.sha256(data).hexdigest() == h, "读取时稿件被更新")
        g = json.loads(data)
        require(g["char"] == k and len(g["strokes"]) == len(g["medians"]) ==
                len(index.order[k]["official"]), f"{k} 字头或笔数不一致")
        result[k] = (g, h)
    require(hashfile(marker) == signature, "读取时验收版本已改变")
    return signature, result


def load_tier(path):
    raw = path.read_text().splitlines()
    entries = {json.loads(line)["char"]: line for line in raw}
    require(len(entries) == len(raw), "原始发布文件有重复字")
    return entries


def compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1, allow_nan=False))


def prepare(repo, index, report, folder, mode, minimum=None):
    release = repo/"build"
    exporter = repo/"scripts/build/export-site-manifest.mjs"
    validator = repo/"scripts/build/validate.mjs"
    names = [f"gsc_tier_{t}.txt" for t in (1,2,3)]
    files = names + ["site-manifest.json", "coverage.json", "validation.json"]
    before = {name: hashfile(release/name) for name in files}
    subprocess.run(["node", exporter, "--check"], check=True, cwd=repo)
    groups, target = select(index, report, minimum)
    signature, current = signed(index, target)
    source = read(release/"site-manifest.json")
    tier1 = load_tier(release/names[0])
    require(set(tier1) == {k for k, v in source["characters"].items() if v["tier"] == 1},
            "旧清单和一级字表不一致")
    out = folder/"build"
    out.mkdir(parents=True)
    (folder/"scripts/build").mkdir(parents=True)
    for p in ("data", "vendor", "scripts/candidate-inspection"):
        (folder/p).symlink_to(repo/p, target_is_directory=True)
    copy2(validator, folder/"scripts/build/validate.mjs")
    for name in names[1:]:
        copy2(release/name, out/name)
    entries = tier1.copy()
    changed, inserted, retained = [], [], []
    for k in index.tiers[0][1]:
        if k not in target:
            continue
        g = current[k][0]
        record = {tag: g[tag] for tag in ("char", "strokes", "medians")}
        if k in entries:
            if mode == "append" or json.loads(entries[k]) == record:
                retained.append(k)
                continue
            if mode == "unconfirmed":
                review = read(repo/f"data/reviews/{ord(k):x}.json", {})
                if review.get("confirmed"):
                    retained.append(k)
                    continue
            changed.append(k)
        else:
            inserted.append(k)
        entries[k] = compact(record)
    (out/names[0]).write_text("".join(entries[k]+"\n" for k in index.tiers[0][1] if k in entries))
    exported = load_tier(out/names[0])
    require(exported == entries and set(entries) == tier1.keys() | target.keys(),
            "一级文件有漏字或重复字")
    require(all(entries[k] == v for k,v in tier1.items() if k not in changed), "改动了范围外字稿")
    coverage = read(release/"coverage.json")
    coverage["generated_at"] = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
    coverage["accepted_total"] = len(source["characters"]) + len(inserted)
    for level, filename in enumerate(names, 1):
        table = index.tiers[level-1][1]
        present = load_tier(out/filename)
        lack = [k for k in table if k not in present]
        require(list(present) == [k for k in table if k in present], "发布字序不合规范")
        coverage["totals"][str(level)] = dict(target=len(table), accepted=len(present), missing=len(lack))
        coverage["missing_chars"][str(level)] = lack
    dump(out/"coverage.json", coverage)
    subprocess.run(["node", "scripts/build/validate.mjs"], cwd=folder, check=True)
    verdict = read(out/"validation.json")
    require(verdict["problem_count"] == 0 and verdict["entries"] == verdict["unique"] ==
            coverage["accepted_total"], "发布字数或笔数校验失败")
    script = """
        import fs from 'node:fs';
        import {buildManifest} from './scripts/build/export-site-manifest.mjs';
        const dir = process.argv[1];
        const {manifest, missing, dropped} = buildManifest({dir});
        fs.writeFileSync(dir + '/build/site-manifest.json', JSON.stringify(manifest)+'\\n');
        console.log('没有独立样本的写法',missing,'未高亮',dropped.length);
    """
    subprocess.run(["node", "--input-type=module", "-e", script, folder], cwd=repo, check=True)
    result = read(out/"site-manifest.json")
    members = result["characters"]
    require(result["schema"] == 1 and set(members) == source["characters"].keys() | target.keys()
            and result["release"]["accepted"] == len(members), "网站清单有漏字或多余字")
    for k,line in entries.items():
        require(members[k]["tier"] == 1 and len(members[k]["parts"]) == len(json.loads(line)["strokes"]),
                f"{k} 层级或逐笔归属不一致")
    by_radical = Counter((target[k],members[k]["radical"]) for k in target)
    note = dict(mode=mode, minimum=minimum, groups=groups, total=len(target), inserted="".join(inserted),
                changed="".join(changed), kept="".join(retained), stage=folder.name,
                release=result["release"], previous=source["release"], before=before,
                after={name: hashfile(out/name) for name in files}, active=signature,
                verified={k:v[1] for k,v in current.items()},
                group_keys=[[name,radical,n] for (name,radical),n in by_radical.items()])
    dump(folder/"audit.json",note)
    print(folder, len(target), "新增",len(inserted),"修订",len(changed),"保留",len(retained),
          "归部键",len(by_radical),result["release"])
    return note

def install(repo, folder, note):
    release = repo/"build"
    backup = folder/"backup"
    backup.mkdir()
    names = ["gsc_tier_1.txt", "coverage.json", "validation.json", "site-manifest.json"]
    temps = {}
    installed = []
    try:
        for name in names:
            copy2(release/name, backup/name)
            require(hashfile(backup/name) == note["before"][name], "旧发布内容已变化")
            with tempfile.NamedTemporaryFile(dir=release, prefix=".site-", delete=False) as tmp:
                temps[name] = Path(tmp.name)
            copy2(folder/"build"/name, temps[name])
            require(hashfile(temps[name]) == note["after"][name], "暂存副本不一致")
        for name, h in note["before"].items():
            require(hashfile(release/name) == h, "并行发布，保留现有文件")
        for name in names:
            os.replace(temps[name],release/name)
            installed.append(name)
        subprocess.run(["node","scripts/build/export-site-manifest.mjs","--check"],cwd=repo,check=True)
        require(all(hashfile(release/name) == h for name,h in note["after"].items()), "写入后摘要不符")
    except BaseException:
        for name in reversed(installed):
            if hashfile(release/name) == note["after"][name]:
                copy2(backup/name,temps[name])
                os.replace(temps[name],release/name)
        raise
    finally:
        for tmp in temps.values():
            tmp.unlink(missing_ok=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("base", type=Path)
    ap.add_argument("report", type=Path)
    ap.add_argument("--repo", type=Path, required=True)
    ap.add_argument("--mode", choices=("append","replace","unconfirmed"), default="append")
    ap.add_argument("--min-group-size", type=int)
    ap.add_argument("--install", action="store_true")
    args = ap.parse_args()
    base = args.base.resolve()
    repo = args.repo.resolve()
    index = Inventory(base)
    folder = Path(tempfile.mkdtemp(prefix="site-",dir=base))
    note = prepare(repo,index,args.report,folder,args.mode,args.min_group_size)
    if args.install and (note["inserted"] or note["changed"]):
        signature, rows = signed(index, note["verified"])
        require(signature == note["active"] and note["verified"] == {k:v[1] for k,v in rows.items()},
                "发布前验收版本改变")
        install(repo,folder,note)


if __name__ == "__main__":
    main()
