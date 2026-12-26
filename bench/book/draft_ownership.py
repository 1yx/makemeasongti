"""Prepare the independent reading queue for neighboring-stroke review.

Old QA is used only to form the task list and to route duplicate work. It is
not consulted by any geometry or editing routine. Original paths are read-only.
"""
from __future__ import annotations

import json
from pathlib import Path
from draft_junctions import BOOK, ROOT, write, digest
from bench.book.artifacts import file_key

OUT=BOOK/"ownership"


def read(path):
    return json.loads(path.read_bytes())


def status(done, revised, keys, total, *, state="working", stage="复查邻笔归属"):
    write(BOOK/"agents/drafts.json",dict(stage=stage,task="邻笔归属复查",upstream="落盘稿件",
        released=total,prior_extra=174,phase="verify",done=done,total=total,changed=revised,
        status=state,keys="".join(keys)[:8]))


def latest(key, file):
    candidate = Path(file)
    for label in ("order4","review6"):
        folder=BOOK/label/"glyphs"
        path=folder/f"{file_key(key)}.json"
        if path.is_file() and (not candidate.exists() or path.stat().st_mtime_ns>=candidate.stat().st_mtime_ns):
            candidate=path
    return candidate.resolve()


def prepare():
    tasks=read(BOOK/"pending-why.json")
    current=read(BOOK/"manifest.json")
    queue={}
    routed={}
    for key,data in tasks.items():
        if "stroke_ownership" not in data[-1]:
            continue
        tags=[tag for group in data[3:5] for tag in group if isinstance(tag,str)]
        if tags:
            routed[key]=tags
        file=latest(key,current[key])
        if not file.is_relative_to(ROOT):
            raise ValueError("source outside workspace")
        queue[key]=dict(file=str(file.relative_to(ROOT)),deferred="repairs" in file.parts)
    write(OUT/"overlap.json",routed)
    write(OUT/"queue.json",queue)
    now=[k for k,v in queue.items() if not v["deferred"]]
    status(0,0,now,len(queue),stage="准备分笔对照")


if __name__=="__main__":
    prepare()
