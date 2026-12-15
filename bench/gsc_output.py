"""Build an offline comparison and a separate, unconfirmed candidate set."""

import argparse
import json
import shutil
from pathlib import Path


def read(file):
    return json.loads(file.read_text())


def affected(rows):
    # Trace the source stroke range, not just the character. A match on an
    # unaffected part does not count as exposure to the discrepant stroke.
    risk = {}
    result = []
    for row in rows:
        k = row["char"]
        inherited = set()
        for part in row.get("parts", []):
            source = part["char"]
            for offset, target in enumerate(part["slots"]):
                slot = part["start"] + offset
                if slot in risk.get(source, set()):
                    inherited.add(target)
                    result.append(
                        dict(
                            source=source,
                            slot=slot,
                            target=k,
                            stroke=target,
                            state=row["state"],
                            disagrees=target in row["bad_slots"]
                            if "bad_slots" in row
                            else None,
                        )
                    )
        risk[k] = inherited | set(row.get("bad_slots", []))
    return result


def output(base, export):
    data = read(base / "evaluation.json")
    rows = data["rows"]
    summary = data["summary"]
    trace = affected(rows)
    summary["exposed"] = len({t["target"] for t in trace})
    summary["discrepant_exposed"] = sorted(
        {t["target"] for t in trace if t["disagrees"]}
    )
    (base / "exposure.json").write_text(json.dumps(trace, ensure_ascii=False, indent=2))
    data["glyphs"] = {}
    for row in rows:
        k = row["char"]
        if "control" in row:
            files = [
                base / "control" / "glyphs",
                base / "glyphs",
                Path("data/reviewed"),
            ]
            data["glyphs"][k] = [
                read(p / f"{k}.json")
                if (p / f"{k}.json").exists()
                and (i == 2 or (row if i else row["control"])["state"] != "failed")
                else None
                for i, p in enumerate(files)
            ]
    (base / "compare.html").write_text(
        Path("bench/gsc.html")
        .read_text()
        .replace(
            "DATA_HERE", json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        )
    )
    if export:
        assert len(rows) == len(read(base / "plan.json")["chars"]) == 3500
        assert len(data["glyphs"]) == len(read(base / "control" / "plan.json")["chars"])
        dest = Path("data/candidates") / base.name
        dest.mkdir(parents=True, exist_ok=False)
        shutil.copytree(base / "glyphs", dest / "glyphs")
        for file in (
            "lineage.json",
            "evaluation.json",
            "pool.json",
            "exposure.json",
            "summary.json",
            "plan.json",
        ):
            shutil.copyfile(base / file, dest / file)
        (dest / "README.md").write_text(
            "GSC 一级递归实验候选，未经人工入库。glyphs 含所有已生成字，包括复看和阻断项。pool.json 仅列本次机器通过、可供后续轮次使用的模板。evaluation.json 记录每字判定、来源笔号和对照分数。exposure.json 追踪与确认稿不一致的笔号是否被引用，引用不能证明错误已传播。\n"
        )
        (Path("reports") / (base.name + ".json")).write_text(
            json.dumps(summary, ensure_ascii=False, indent=2)
        )
    print(summary["exposed"], summary["discrepant_exposed"])


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("run", type=Path)
    p.add_argument("--export", action="store_true")
    args = p.parse_args()
    output(args.run, args.export)
