"""Fingerprint the independent hold-out set and report target-stroke recall.

This code is strictly for validation. Neither the cutter nor the checker reads
the list of expected answers. Original reviews remain read-only.
"""
from collections import Counter
import argparse
from pathlib import Path
import json
import hashlib
import os
import subprocess

from bench.rejected_report import CASES, DATA, rejected_paths
from engine.admission import templates
from bench.book.artifacts import file_key
from bench.book.independent import inspect, read, save
from bench.book.bulk_quad import inspect as compare


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def materialize(book):
    out=book/"contrast"
    table=read(book/"input.json")
    atlas=json.loads((DATA/"candidates/stroke_atlas/atlas.js").read_text().split("=",1)[1][:-1])
    pending=read(DATA/"dimension-reviews/dim3.json")["rejected"]
    index=read(DATA/"rejected/index.json")
    def cases():
        for k,focus in CASES.items():
            paths,medians=rejected_paths(k,index.get(k),atlas,pending,with_lines=True)
            if not medians:
                raise ValueError("驳回稿缺中线 "+k)
            yield "rejected",dict(char=k,strokes=paths,medians=medians),focus,"历史驳回"
        for k,(file,signed,kind) in templates(DATA,"").items():
            if kind!="human" or k not in table:
                continue
            if (file.parent.name=="reviewed" and
                  read(DATA/"reviews"/f"{ord(k):x}.json")["decision"]!="reviewed_pass"):
                continue
            if digest(file)!=signed:
                raise ValueError("确认稿签名不一致 "+k)
            yield "confirmed",read(file),[],str(file)
        fx=Path("tests/fixtures/crossing_stems")
        yield "crossing_before",read(fx/"before.json"),[10],"本次交叉案例"
        yield "crossing_approved",read(fx/"approved.json"),[],"本次用户确认"
    records=[]
    for group,g,focus,origin in cases():
        k=g["char"]
        path=out/group/"glyphs"/(file_key(k)+".json")
        path.parent.mkdir(parents=True,exist_ok=True)
        save(path,g)
        records.append(dict(group=group,char=k,focus=focus,origin=origin,sha256=digest(path),
                            file=str(path.relative_to(book))))
    save(out/"manifest.json",records)
    print("验证样本",Counter(r["group"]for r in records))


def browser(book):
    """Replay each signed set at 100px and 400px without touching production."""
    book=book.resolve()
    out=book/"contrast"/"screens"
    out.mkdir(parents=True,exist_ok=True)
    for name in ("external","data"):
        item=out/name
        if not item.exists():
            item.symlink_to(book/name,target_is_directory=True)
        if item.resolve()!=(book/name).resolve():
            raise ValueError("历史样本与字库来源不同")
    src=Path(__file__).resolve().with_name("screen.mjs")
    rows=read(book/"contrast"/"manifest.json")
    job=book/"progress"/"holdout.json"
    job.parent.mkdir(exist_ok=True)
    count=0
    for group in dict.fromkeys(row["group"]for row in rows):
        files={r["char"]:str(book/r["file"])for r in rows if r["group"]==group}
        save(job,dict(name="历史对照稿的网页复验",done=count,total=len(rows),
                      keys="".join(files)[:8],batch=True))
        index=out/(group+".json")
        save(index,files)
        subprocess.run(["node",str(src),str(index),group,str(book.parents[3])],
                       cwd=out,check=True)
        for k,path in files.items():
            result=read(out/group/(file_key(k)+".json"))
            if result["sha256"]!=digest(Path(path)) or result["version"]!=digest(src):
                raise ValueError("历史样本网页检查版本不符 "+k)
        count+=len(files)
    if count!=len(rows):
        raise ValueError("历史样本网页检查数量不符")
    save(job,dict(name="历史对照稿的网页复验",done=count,total=count,keys="",batch=True))


def checks(record):
    k=record["char"]
    f=Path(record["file"])
    if record["sha256"]!=digest(f):
        raise ValueError("样本版本不符 "+k)
    d=inspect(k,f)
    _,q=compare((k,f))
    events=[dict(kind=z[0],strokes=[z[1]] if z[1] else []) for z in d["issues"]]
    events.extend(dict(kind="四象限"+r["axis"],strokes=r["strokes"]) for r in q["issues"])
    return events


def evaluate(folder,measure=checks):
    records=read("contrast/manifest.json")
    stats={}
    for row in records:
        grp=row["group"]
        stat=stats.setdefault(grp,Counter())
        events=measure(row)
        row["events"]=events
        hits={i for e in events for i in e["strokes"] if i}
        focus=set(row["focus"])
        stat.update(glyphs=1,flagged=bool(events),clean=not events,
                    explicit_glyphs=bool(focus),target_strokes=len(focus),
                    target_hits=len(focus&hits),any_target=bool(focus&hits),
                    all_target=bool(focus and focus<=hits),
                    unrelated_only=bool(events and focus and not focus&hits))
        row["target_hits"]=sorted(hits&focus)
        row["missed"]=sorted(focus-hits)
    out=dict(counts=stats,rows=records)
    save(Path("contrast")/(folder+".json"),out)
    for group,stat in stats.items():
        print(group,dict(stat),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("book",type=Path)
    parser.add_argument("--prepare",action="store_true")
    parser.add_argument("--name",default="geometry")
    parser.add_argument("--screen",action="store_true")
    opts=parser.parse_args()
    if opts.prepare:
        materialize(opts.book)
    if opts.screen:
        browser(opts.book)
    os.chdir(opts.book)
    evaluate(opts.name)
