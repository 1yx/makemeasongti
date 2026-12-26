"""Cross-check 239 saved SVGs with native ink, the standard and external traces."""
from pathlib import Path
import argparse
import json
import subprocess
from collections import defaultdict

from bench.book.review_board import miniature
from bench.book.review_evidence import ROOT, read
from bench.book.review_solid import prepare, measure, official

SOURCE = ROOT / "drafts" / "glyphs"
TARGET = ROOT / "review5"
EDITS = Path(__file__).with_name("review_drafts_edits.json")
NOTES = Path(__file__).with_name("review_drafts_notes.json")


def ready():
    files = {p.stem: p for p in SOURCE.glob("*.json")}
    if len(files)!=239:
        raise ValueError(f"疑难稿数量变动，当前{len(files)}")
    # Retain project order. No upstream repair records or verdicts are used.
    for k in read(ROOT/"input.json"):
        if k in files:
            yield k,(files[k],None)


def suspects():
    chars = defaultdict(set)
    for source,items in read(ROOT/"alerts-all.json").items():
        if source.startswith("drafts/"):
            for k,i,*features in items:
                chars[k].add(i)
                if source=="drafts/中线共走":
                    chars[k].add(features[0])
    return chars


def boards(rows,edits):
    full=[]
    subset=[]
    loc=suspects()
    for k in rows:
        g=read(TARGET/f"glyphs/{k}.json")
        e=read(TARGET/f"evidence/{k}.json")
        all_ids=list(range(1,len(g["strokes"])+1))
        focus=set(loc.get(k,()))
        focus.update(int(v) for v in edits.get(k,{}).get("changes",{}))
        for item in e["checks"]:
            if (item["outside"] or item["self_cross"] or item["comp"]!=1
                    or item["holes"] or max(item["extents"])>92 or
                    item["exclusive"] < .45*item["area"]):
                focus.add(item["stroke"])
        full.append((k,g,all_ids,"全笔"))
        subset.append((k,g,sorted(focus) or all_ids,"疑笔"))
    miniature(full,"all",TARGET)
    miniature(subset,"focus",TARGET)
    (TARGET/"boards.json").write_text(json.dumps([k for k,g,ids,label in full],ensure_ascii=False))


def run():
    ap=argparse.ArgumentParser()
    for flag in ("draw","measure","official","canvas","strip"):
        ap.add_argument("--"+flag,action="store_true")
    args=ap.parse_args()
    rows=dict(ready())
    catalog=read(ROOT/"data/catalog.json")["characters"]
    edits=read(EDITS) if EDITS.is_file() else {}
    prepare(rows,edits,catalog,TARGET)
    if args.official:
        official(rows,TARGET)
    if args.measure:
        measure(rows,catalog,TARGET)
    if args.draw:
        boards(rows,edits)
    if args.canvas:
        subprocess.run(["node","bench/book/review_canvas.mjs","--drafts"],check=True)
    if args.strip:
        subprocess.run(["node","bench/book/review_strips.mjs"],check=True)


if __name__=="__main__":
    run()
