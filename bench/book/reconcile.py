"""Cross-check a finished edition against the CSV, current evidence and files.

Run this after publishing with --require-pass. The report is a reproducible
inventory of the release, not an additional decision about stroke quality.
"""
import argparse
from collections import Counter
from csv import DictReader, reader
from hashlib import sha256
import json
from pathlib import Path

from bench.book.artifacts import file_key
from bench.book.current import Inventory, stamp
from bench.book.edition import checksum, read
from bench.book.qualification import active_mode, qualify


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check(book, edition):
    book = book.resolve()
    base = book / "editions" / edition
    if base.parent != book / "editions" or not edition or edition in (".", ".."):
        raise ValueError("无效版次")
    summary = read(base / "summary.json")
    index = read(base / "index.json")
    active = read(base / "evaluation.json")
    inventory = Inventory(book)
    candidates = inventory.candidates()
    require(active == read(book / "witness-active.json") and
            active_mode(book, active, stamp) is True and
            active["version"] == summary["version"], "验收版本已变化")
    require(not inventory.conflicts, "存在同父分叉或修订冲突")
    require(checksum(book / "contrast/legacy/rows.json") == active["legacy_sha256"],
            "历史对照版本已变化")
    csv_file, = (Path(f) for f in inventory.plan["hashes"] if Path(f).name == "gsc_db.csv")
    with csv_file.open(encoding="utf-8-sig", newline="") as source:
        order = [r["character"] for r in DictReader(source)]
    for file, digest in inventory.plan["hashes"].items():
        source = Path(file)
        if source.suffix in (".csv", ".tsv"):
            require(checksum(source) == summary["input_sha256"][source.name] == digest,
                    "输入文件有变化 " + source.name)
    require(order == list(index) == list(inventory.order) == list(candidates) ==
            list((base / "characters.txt").read_text(encoding="utf-8")), "字表或顺序不符")
    require(len(order) == len(set(order)) == summary["total"] > 0, "总数或唯一性有误")
    require(summary["edition"] == edition and summary["state"] == "已通过" and
            summary["counts"] == {"已通过": len(order)} and not summary["issues"], "未全量通过")
    with (base / "pending.csv").open(encoding="utf-8-sig", newline="") as pending:
        require(len(list(reader(pending))) == 1, "存在待复核行")
    require(checksum(base / "graphics.txt") == summary["file_sha256"] and
            checksum(base / "evidence.jsonl") == summary["proof_sha256"], "导出文件指纹变化")
    require({p.name for p in (base / "glyphs").iterdir()} ==
            {f"{ord(k):x}.json" for k in order}, "码位文件缺失或多余")
    refs = read(book / "order-reference.json")["codes"]
    counts, by_tier, standards, trajectories = Counter(), {}, Counter(), Counter()
    primary, disagreements, evidence_hash = Counter(), {}, sha256()
    with ((base / "graphics.txt").open(encoding="utf-8") as glyphs,
          (base / "evidence.jsonl").open(encoding="utf-8") as evidence):
        for key, line, row in zip(order, glyphs, evidence, strict=True):
            glyph, report, manifest = json.loads(line), json.loads(row), index[key]
            info = inventory.order[key]
            item = report["checks"]
            name = file_key(key) + ".json"
            dest = base / "glyphs" / f"{ord(key):x}.json"
            h = checksum(dest)
            code = info["official"] or refs[key]
            source = "GF0023" if info["official"] else "order.tsv"
            n = len(code)
            if info["count"] != n:
                disagreements[key] = [info["count"], n]
            require(h == manifest["sha256"] == item["sha256"] == checksum(candidates[key])
                    and glyph == read(dest) and manifest["codepoint"] == dest.stem
                    and glyph["char"] == key == report["char"], "成稿不一致 " + key)
            require(manifest["reference"] == source and manifest["csv"] == info["count"]
                    and item["norm"]["code"] == manifest["seq"] == code and n > 0 and
                    n == manifest["count"] == item["points"] == len(glyph["strokes"])
                    == len(glyph["medians"]), "笔顺或笔数不一致 " + key)
            require(report["status"] == manifest["status"] == "已通过"
                    and not manifest["pending"] and not item["issues"]
                    and manifest["trajectory"] == item["trajectory"]
                    and read(book / "witnesses" / name) == item, "证据不一致 " + key)
            require(qualify(book, active["version"], key, name, candidates[key], h,
                            stamp, independent=True) == (True, True, True), "证据过期 " + key)
            signatures = dict(item["inputs"], witnesses=checksum(book / "witnesses" / name))
            require(signatures == manifest["checks"], "证据签名不一致 " + key)
            counts.update(signatures.keys())
            evidence_hash.update(bytes.fromhex(h))
            standards[source] += 1
            trajectories[item["trajectory"].split("/")[0]] += 1
            primary[read(book / "quad" / name)["reference"] or "无初始外部轨迹"] += 1
    for label, keys in inventory.tiers:
        by_tier[label] = len(keys)
    require(counts == summary["checks"] and trajectories == summary["traces"]
            and sum(r["count"] for r in index.values()) == summary["strokes"]
            and disagreements == summary["conflicts"] == inventory.plan["conflicts"],
            "汇总与单字台账不一致")
    require(active == read(book / "witness-active.json") and inventory.candidates() == candidates
            and not inventory.conflicts, "核对期间发生修订")
    return dict(summary=summary, tiers=by_tier, standards=standards, initial_references=primary,
                glyph_hashes_sha256=evidence_hash.hexdigest(), controls=active["comparison"])


def main():
    command = argparse.ArgumentParser(description=__doc__)
    command.add_argument("book", type=Path)
    command.add_argument("edition")
    command.add_argument("--out", type=Path)
    args = command.parse_args()
    result = check(args.book, args.edition)
    text = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if args.out:
        args.out.write_text(text, encoding="utf-8")
    print(text, end="")


if __name__ == "__main__":
    main()
