"""Read-only analysis of the archived 7,917-character run. Run from the V2 root."""
import csv
import json
from collections import Counter
from hashlib import sha256
from pathlib import Path
import sys

BUILD = Path("build")
PASS = "通过"
SPLIT = "切分待复核"
QA = "验收待复核"
QUAD = "四象限待复核"


def read(path):
    return json.loads(path.read_bytes())


def load(name):
    root = BUILD / name
    rows = read(root / "results.json")
    assert Counter(r["state"] for r in rows.values()) == read(root / "summary.json")["counts"]
    return rows


def pending(rows):
    return {k for k, v in rows.items() if v["state"] != PASS}


def paths(row, k):
    base = Path(row["folder"])
    return base / "detail" / f"{k}.json", base / "detail" / f"{k}-qa.json", base / "glyphs" / f"{k}.json"


def signature(row, k):
    detail, _, glyph = paths(row, k)
    if row["state"] == SPLIT:
        cut = read(detail)
        assert not cut["outline_gate"]["passed"]
        return ("draft", cut["review_outlines"])
    g = read(glyph)
    return ("glyph", g["strokes"], g["medians"])


def matches(cut):
    return sorted((m["char"], m.get("source"), tuple(m.get("slots", [])),
                   m.get("target"), m.get("count"), (m.get("approval") or {}).get("sha256"))
                  for m in cut["matches"])


def movement(old, new):
    assert old.keys() == new.keys() and pending(new) <= pending(old)
    stats = Counter()
    for k in pending(old):
        x, y = signature(old[k], k), signature(new[k], k)
        outcome = "新增通过" if new[k]["state"] == PASS else "仍待复核"
        change = ("阶段变化" if x[0] != y[0] else "草稿相同" if x == y and x[0] == "draft"
                  else "成稿相同" if x == y else "仅中线变化" if x[1] == y[1] else "轮廓变化")
        stats[outcome, change] += 1
    return stats


def diagnose(rows, prev, history, stream, times):
    stats = Counter()
    details = Counter()
    writer = csv.writer(stream)
    writer.writerow(["字", "当前状态", "第六至十轮状态", "第9和10轮同稿", "第9和10轮同模板映射",
                     "原因", "笔号与提示", "切分时记录", "三种检索共同失败笔号", "第10轮切分估计秒数", "相对目录"])
    for k in sorted(pending(rows), key=lambda k: (-times.get(k, 0), k)):
        row = rows[k]
        state = row["state"]
        detail, qa, glyph = paths(row, k)
        cut = read(detail)
        gate = cut["outline_gate"]
        hist = [h[k]["state"] for h in history]
        same = signature(row, k) == signature(prev[k], k)
        identical = matches(cut) == matches(read(paths(prev[k], k)[0]))
        stats[state, "总计"] += 1
        stats[state, "六至十轮同状态"] += len(set(hist)) == 1
        stats[state, "九十轮同稿"] += same
        stats[state, "九十轮同映射"] += identical
        stats[state, "九十轮同稿且同映射"] += identical and same
        records, hints, common = [], [], []
        if state == SPLIT:
            modes = {item["mode"]: item.get("failed") for item in gate["retrieval_trials"]}
            order, trace, spatial = [set(modes.get(i) or []) for i in ("order", "trace", "spatial")]
            common = sorted(order & trace & spatial)
            stats[state, "三种检索共同失败笔"] += bool(common)
            stats[state, "三种检索失败笔完全一致"] += bool(common) and order == trace == spatial
            bad = [i for i in gate["checks"] if i.get("reason")]
            reasons = sorted({i["reason"] for i in bad})
            hints = [f"{i['stroke']}{i['name']} {i['reason']}" for i in bad]
            stats[state, "仅缺少同类样本"] += reasons == ["缺少同类样本"]
            stats[state, "多笔"] += len(bad) > 1
            stats[state, "未采纳替换"] += not any(t.get("adopted") for t in gate["trials"])
            stats[state, "无替换记录"] += not gate["trials"]
        else:
            d = read(qa)
            v = d["verdict"]
            assert sha256(glyph.read_bytes()).hexdigest() == v["glyph_sha256"]
            reasons = v["reasons"]
            hints = [f"{i.get('stroke')} {i['rule']} {i.get('detail','')}" for i in v["stroke_checks"]]
            if not hints:
                hints = [f"{i} 疑笔" for i in v.get("suspect_strokes", [])] or ["未记具体笔号"]
            if state == QUAD and "quad_order" in reasons:
                m = d["quad_checks"]["measurements"]
                mode = ("无配对" if not m["pairs"] else "笔数不同" if m["ref_count"] != m["strokes"]
                        else "同笔数异序")
                stats[state, mode] += 1
                stats[state, "仅笔顺"] += reasons == ["quad_order"]
            if state == QA:
                tags = set()
                suspect = [i for i in d["shape_checks"] if i["suspect"]]
                stats[state, "仅笔型"] += reasons == ["stroke_shape"]
                stats[state, "仅笔型且一笔"] += reasons == ["stroke_shape"] and len(suspect) == 1
                for i in suspect:
                    r = gate["checks"][i["stroke"] - 1]
                    assert not r.get("reason") and r["stroke"] == i["stroke"]
                    marks = [t for t in r if t.endswith("_check")]
                    tags.update(marks)
                    records.append(str(i["stroke"]) + " " + "/".join(marks))
                    stats[state, "疑笔"] += 1
                    stats[state, "同参考同分类"] += bool(i.get("references")) and all(
                        r.get(x) == i.get(x) for x in ("references", "features", "model"))
                    stats[state, "切分接缝与终验原因相同"] += r.get("seam_check", {}).get("previous") == i.get("reason") and bool(i.get("reason"))
                for tag in tags:
                    stats[state, tag] += 1
                if tags & {"seam_check", "peer_check"}:
                    stats[state, "接缝或同类"] += 1
                why = {i["reason"] for i in suspect}
                if reasons == ["stroke_shape"] and why and why <= {"整体差异", "局部差异"}:
                    stats[state, "仅整体或局部差异"] += 1
                if reasons == ["stroke_shape"] and why == {"缺少同类样本"}:
                    stats[state, "仅缺少同类样本"] += 1
                details.update((state, x) for x in why)
        details.update((state, x) for x in set(reasons))
        writer.writerow([k, state, "→".join(hist), int(same), int(identical), "|".join(reasons),
                         "|".join(hints), "|".join(records), "|".join(map(str, common)),
                         round(times[k], 2) if k in times else "", str(detail.parent.parent.relative_to(Path.cwd()))])
    print(dict(stats), file=sys.stderr)
    print(details.most_common(40), file=sys.stderr)


def coverage(rows):
    criteria = Counter()
    for k, row in rows.items():
        if row["state"] != PASS:
            continue
        _, qa, glyph = paths(row, k)
        d = read(qa)
        v = d["verdict"]
        assert v["verdict"] == "machine_pass" and not d["quad_checks"]["issues"]
        assert v["glyph_sha256"] == sha256(glyph.read_bytes()).hexdigest()
        criteria[v["criterion"]] += 1
    print("通过稿记录版本", criteria, file=sys.stderr)


def timing(old, new):
    """Estimate worker time on the original filesystem only, using creation timestamps."""
    root = BUILD / "dual_round10" / "round10"
    pool = read(root / "pool.json")
    added = pool.keys() - read(BUILD / "dual_round9/round09/pool.json").keys()
    uses, changes, attempts = Counter(), Counter(), Counter()
    for k in pending(old):
        cut = read(paths(new[k], k)[0])
        uses[bool(added.intersection(m["char"] for m in cut["matches"])), new[k]["state"] == PASS] += 1
        if new[k]["state"] == SPLIT:
            attempts[len(cut["outline_gate"]["retrieval_trials"])] += 1
        if new[k]["state"] == PASS and old[k]["state"] != SPLIT:
            before, after = [read(paths(r[k], k)[1])["verdict"] for r in (old, new)]
            if before["glyph_sha256"] == after["glyph_sha256"]:
                changes[tuple(before["reasons"])] += 1
    print("新增模板数、是否选用与是否通过", len(added), uses, file=sys.stderr)
    print("相同文件转通过的原原因", changes, "未过切分的检索记录数", attempts, file=sys.stderr)
    if not hasattr(root.stat(), "st_birthtime"):
        return {}
    elapsed = critical = 0
    times = {}
    for folder in sorted(root.glob("batch*")):
        start = folder.stat().st_birthtime
        end = (folder / "done.json").stat().st_mtime
        elapsed += end - start
        finishes = []
        for log in folder.glob("split-*.log"):
            t = log.stat().st_birthtime
            for line in log.read_text().splitlines():
                k = line.split()[0]
                assert k not in times and Path(new[k]["folder"]) == folder.resolve()
                u = (folder / "detail" / f"{k}.json").stat().st_birthtime
                if not start <= t <= u <= end:
                    print("创建时间已变化，略过耗时估计", file=sys.stderr)
                    return {}
                times[k] = u - t
                t = u
            finishes.append(t)
        critical += max(finishes) - start
    assert times.keys() == pending(old)
    same = [k for k in times if old[k]["state"] == new[k]["state"] == SPLIT
            and signature(old[k], k) == signature(new[k], k)]
    slow = sorted(times, key=times.get, reverse=True)[:50]
    print("批次秒数、最慢切分完成秒数之和", elapsed, critical, file=sys.stderr)
    print("最慢50字", Counter((old[k]["state"], new[k]["state"]) for k in slow), file=sys.stderr)
    for group in [times, slow, same]:
        print("字数和累计切分秒数", len(group), sum(times[k] for k in group), file=sys.stderr)
    for state in sorted({old[k]["state"] for k in times}):
        keys = [k for k in times if old[k]["state"] == state]
        print(state, len(keys), sum(times[k] for k in keys),
              Counter(new[k]["state"] for k in keys), file=sys.stderr)
    return times


def main():
    names = ["dual_7917", "dual_round5_p0", *(f"dual_round{i}" for i in range(6, 11)),
             *(f"dual_round10_inc0{i}" for i in range(1, 4))]
    runs = [load(n) for n in names]
    for n, rows in zip(names, runs):
        print(n, len(rows), len(pending(rows)), file=sys.stderr)
    for n, old, new in zip(names[3:7], runs[2:6], runs[3:7]):
        print(n, movement(old, new), file=sys.stderr)
    last = runs[-1]
    coverage(last)
    times = timing(runs[5], runs[6])
    assert all(last[k] == runs[6][k] for k in pending(last))
    diagnose(last, runs[5], runs[2:7], sys.stdout, times)


if __name__ == "__main__":
    main()
