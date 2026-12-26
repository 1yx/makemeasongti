"""Reproduce the source rows behind cross-font order and direction differences.

Run from the project root with PYTHONPATH=. and the project interpreter:
  bench/book/order_witness.py collect
  bench/book/order_witness.py measure [--batches N ...]
  bench/book/order_witness.py publish --through N

The witnesses index selects work and identifies the reference file. No
quadrant assignments, similarity scores, previous decisions or repair history
enter the new measurements. No production verdict is written.
"""
from argparse import ArgumentParser
from collections import Counter
from hashlib import sha256
from pathlib import Path
import json
import re

from bench.book.artifacts import file_key
from order_roll import BOOK, digest, read, save


OUT = BOOK / "order8"
QUEUE = OUT / "queue.json"
LEDGER = OUT / "records.json"
INPUT = OUT / "input"


def packet(directory, key):
    return directory / (file_key(key) + ".json")


def batches():
    return read(QUEUE)


def progress(status="working", keys=""):
    groups = batches()
    serial = "".join(groups)
    rows = read(LEDGER) if LEDGER.exists() else {}
    done = len(rows)
    if not set(rows) <= set(serial) or status == "done" and done != len(serial):
        raise ValueError("进度与记录不符")
    prior = sum(len(read(BOOK/f"order{i}/records.json")) for i in range(3, 8))
    info = dict(stage="逐笔复核", task="楷体异序与方向独立交叉复核",
                upstream="四象限、官方红墨和外部实样", prior_extra=prior, phase="verify",
                released=len(serial), total=len(serial), done=done,
                changed=sum(x["changed"] for x in rows.values()), status=status,
                keys=keys[:8] or serial[done:done+8])
    save(BOOK/"agents/order.json", info)
    print(info, flush=True)


def inventory():
    items = {}
    for k, src in read(BOOK/"manifest.json").items():
        path = packet(BOOK/"witnesses", k)
        w = read(path)
        alerts = []
        for issue in w["issues"]:
            if issue["kind"] not in ("四象限order", "四象限direction"):
                continue
            # Pinpoint the originally reported pair. Its geometric measurements
            # remain isolated from the matching and from the new raw tables.
            partner = re.search(r"楷体第\s*([0-9]+)\s*笔", issue.get("detail", ""))
            alerts.append(dict(axis=issue["kind"].removeprefix("四象限"),
                               strokes=issue["strokes"],
                               cited=int(partner[1]) if partner else None))
        if not alerts or not w["trajectory"]:
            continue
        quad = read(packet(BOOK/"quad", k))
        if quad["reference"] != w["trajectory"]:
            raise ValueError("楷体来源已变 " + k)
        draft = Path(src)
        doc = read(draft)
        if doc["char"] != k or len(doc["medians"]) != len(doc["strokes"]):
            raise ValueError("缺少成稿笔画 " + k)
        ref_count = quad["measurement"]["ref_count"]
        group = (0 if any(a["axis"] == "direction" for a in alerts)
                 else 1 if len(doc["medians"]) == ref_count else 2)
        items[k] = dict(group=group, source=src, source_sha256=digest(draft),
                        witness_sha256=digest(path), witness_source=w["sha256"], alerts=alerts,
                        ref=w["trajectory"], ref_sha256=quad["reference_sha256"],
                        ref_count=ref_count, count=len(doc["medians"]))
    return items


def external(items):
    refs = {k: {} for k in items}
    sources = {"Make Me a Hanzi": BOOK/"vendor/makemeahanzi/graphics.txt"}
    for locale in ("ZhHans", "ZhHant", "Ja", "Ko"):
        sources["AnimCJK/" + locale] = BOOK/f"external/graphics{locale}.txt"
    for name, path in sources.items():
        with path.open("rb") as stream:
            for i, line in enumerate(stream, 1):
                row = json.loads(line)
                k = row["character"]
                if k not in items or not row.get("medians"):
                    continue
                h = sha256(line.strip()).hexdigest()
                if name == items[k].get("ref") and h != items[k]["ref_sha256"]:
                    continue
                refs[k][name] = dict(path=str(path), line=i, sha256=h,
                                     strokes=row["strokes"], medians=row["medians"])
    for k, item in items.items():
        if "ref" not in item:
            continue
        chosen = refs[k][item["ref"]]
        if chosen["sha256"] != item["ref_sha256"] or len(chosen["medians"]) != item["ref_count"]:
            raise ValueError("未找到同版楷体 " + k)
    return refs


def controls(keys):
    """Preserve the raw examples cited in a comparative note, without assigning them."""
    filename = OUT/"controls.json"
    if not keys:
        keys = "".join(read(filename))
    examples = external({k: {} for k in keys})
    inventory = read(BOOK/"input.json")
    author = read(BOOK/"order-reference.json")["codes"]
    annex = read(BOOK/"annex-c.json")["rows"]
    red = {}
    for p in (BOOK/"visible-standard").glob("*.json"):
        red.update({k:v for k,v in read(p).items() if k in examples})
    rows = {}
    for k in keys:
        rows[k] = dict(gf=inventory.get(k,{}).get("official"), red=red.get(k),
                       annex=annex.get(k), author=author.get(k), examples=examples[k])
    save(filename, rows)
    print(len(rows), "official", len(red), "empty",
          "".join(k for k in keys if k not in red and not examples[k]))


def refresh(keys):
    """Retain the original research questions after the live issue list changes."""
    manifest = read(BOOK/"manifest.json")
    items = {}
    for k in keys:
        old = read(packet(INPUT, k))
        quad = read(packet(BOOK/"quad", k))
        source = Path(manifest[k])
        doc = read(source)
        if (old["ref"] != quad["reference"] or
                old["ref_sha256"] != quad["reference_sha256"] or
                old["ref_count"] != quad["measurement"]["ref_count"]):
            raise ValueError("对照样本已变，须另建核查 " + k)
        if (doc["char"] != k or len(doc["strokes"]) != old["count"] or
                len(doc["medians"]) != old["count"]):
            raise ValueError("笔号不再对应 " + k)
        # Keep the historical warning's digest, rather than attributing the
        # warning to the current live witness. Only the submitted glyph changes.
        fixed = ("group", "witness_sha256", "witness_source", "alerts", "ref",
                 "ref_sha256", "ref_count", "count")
        items[k] = dict({name: old[name] for name in fixed},
                        source=str(source), source_sha256=digest(source))
    return items


def collect(keys, size, report_progress=True):
    items = refresh(keys) if keys else inventory()
    if not keys:
        pool = sorted(items, key=lambda k: (items[k]["group"], items[k]["ref"], k))
        labels = ["".join(k for k in pool if items[k]["group"] == n) for n in range(3)]
        q = [s[i:i+size] for s in labels for i in range(0, len(s), size)]
        if QUEUE.exists() and LEDGER.exists() and q != batches():
            raise ValueError("有已记录的版本，请按原队列指定 --keys 刷新")
        save(QUEUE, q)
    refs = external(items)
    ann = read(BOOK/"annex-c.json")
    author = read(BOOK/"order-reference.json")
    native = read(BOOK/"input.json")
    raw = read(BOOK/"external/kage/segments.json")
    ordered = read(BOOK/"external/kage/ordered.json")
    official = {}
    for page in (BOOK/"visible-standard").glob("*.json"):
        official.update({k: v for k, v in read(page).items() if k in items})
    if read(BOOK/"visible-standard.json")["errors"]:
        raise ValueError("官方原页红墨提取不全")
    for k, item in items.items():
        doc = Path(item["source"])
        if item["source_sha256"] != digest(doc):
            raise ValueError("并行作业改变当前稿 " + k)
        gf = native[k]["official"]
        if bool(gf) != (k in official):
            raise ValueError("规范原页缺笔 " + k)
        base = packet(INPUT, k)
        font = BOOK/f"data/font-inputs/{ord(k):x}.json"
        if base.exists():
            old = read(base)
            if old["source_sha256"] != item["source_sha256"]:
                save(OUT/"history"/(old["source_sha256"]+".json"), old)
        row = dict(**item, char=k, document=read(doc), font_sha256=digest(font), ink=read(font)["path"],
                   examples=refs[k], gf=gf, red=official.get(k), annex=ann["rows"].get(k),
                   author=author["codes"].get(k), kage=raw["rows"].get(k),
                   mapped=(ordered["rows"].get(k) or {}).get("axes"),
                   mapped_by=(ordered["rows"].get(k) or {}).get("rule"))
        save(base, row)
    anchors = ["input.json", "visible-standard.json", "annex-c.json", "order-reference.json",
               "external/kage/segments.json", "external/kage/ordered.json"]
    provenance = dict(inputs={name: digest(BOOK/name) for name in anchors},
                      gf=read(BOOK/"visible-standard.json"), annex_sha256=ann["pdf_sha256"],
                      author_url=author["url"], author_blob=author["blob"], kage_url=raw["url"])
    save(OUT/"sources.json", provenance)
    print("collected", len(items), Counter(v["ref"] for v in items.values()),
          "official", len(official), "extras", Counter(map(len, refs.values())),
          "outdated", "".join(k for k, v in items.items() if v["source_sha256"] != v["witness_source"]))
    if report_progress:
        progress()


def main():
    ap = ArgumentParser(description=__doc__)
    ap.add_argument("task", choices=("collect", "controls", "measure", "sheet", "publish", "progress"))
    ap.add_argument("--size", type=int, default=16)
    ap.add_argument("--keys", default="")
    ap.add_argument("--batches", type=int, nargs="+")
    ap.add_argument("--through", type=int)
    ap.add_argument("--no-progress", action="store_true",
                    help="仅刷新旧批次的原始观察，不覆盖正在进行的其他批次进度")
    ap.add_argument("--status", choices=("working", "waiting", "done"), default="working")
    opts = ap.parse_args()
    if opts.task == "collect":
        collect(opts.keys, opts.size, not opts.no_progress)
    elif opts.task == "controls":
        controls(opts.keys)
    elif opts.task == "measure":
        from order_silhouettes import measure
        groups = batches()
        for n in opts.batches or range(1, len(groups)+1):
            measure(n, groups[n-1])
    elif opts.task == "sheet":
        from order_witness_sheet import sheet
        groups = batches()
        for n in opts.batches or range(1, len(groups)+1):
            sheet(n, groups[n-1])
    elif opts.task == "publish":
        from order_witness_report import publish
        publish(opts.through or len(batches()))
        if not opts.no_progress:
            progress(opts.status, opts.keys)
    else:
        progress(opts.status, opts.keys)


if __name__ == "__main__":
    main()
