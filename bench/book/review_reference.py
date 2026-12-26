"""Independent comparison evidence for the saved review candidates.

Look for small inward notches between two straight, parallel lengths of rail.
Require a real edge shared with the source font even if the crossing stroke covers
the other edge. Report coordinates for inspection, never alter a source contour.
"""
from collections import Counter
import json
from pathlib import Path
import re

import cv2
from engine.quad_audit import references, measure_quad, decide
from bench.book.review_evidence import OUT, ROOT, read, sha, subset, poly


def edges(path):
    for section in path.split("M ")[1:]:
        entries = []
        for item in re.split(r" (?=[LQC] )",section.strip().rstrip(" Z")):
            t = item.split()
            entries.append((t[0] if t[0] in ("Q", "C", "L") else "M", tuple(map(float,t[-2:]))))
        if not entries:
            continue
        if entries[0][1] == entries[-1][1]:
            entries[0] = entries.pop()
        else:
            entries[0] = ("L",entries[0][1])
        yield entries


def edge_key(a,b):
    return tuple(sorted(tuple(round(p,4) for p in xy) for xy in (a,b)))


def native_notches(glyph, src):
    # Normalise each rail by an orthogonal rotation. Set orientation from the
    # signed contour area, not from a stroke name or the orientation in a template.
    native = set()
    for loop in edges(src):
        for j,(cmd,p) in enumerate(loop):
            if cmd == "L":
                native.add(edge_key(loop[j-1][1],p))
    found=[]
    for i,stroke in enumerate(glyph["strokes"],1):
        for loop in edges(stroke):
            if len(loop)<5:
                continue
            orientation = sum(loop[t-1][1][0]*v[1]-v[0]*loop[t-1][1][1] for t,(_,v) in enumerate(loop))
            for idx in range(len(loop)):
                span=[loop[(idx+t)%len(loop)] for t in (-2,-1,0,1,2)]
                if any(cmd!="L" for cmd,xy in span[1:]):
                    continue
                left,a,b,c,right=[xy for cmd,xy in span]
                u=0 if abs(c[1]-a[1])<.01 else 1
                v=1-u
                if max(abs(q[v]-a[v]) for q in (left,c,right))>.01:
                    continue
                step = 1 if c[u]>a[u] else -1
                if min((a[u]-left[u])*step,(right[u]-c[u])*step)<10:
                    continue
                width, depth = abs(c[u]-a[u]),abs(b[v]-a[v])
                if not (.1<=width<=10 and .1<=depth<=5):
                    continue
                # A crossing may push the apex fractionally past a rail end.
                if min((b[u]-a[u])*step,(c[u]-b[u])*step)<-depth:
                    continue
                if orientation*step*(b[v]-a[v])*(1-2*u)<=0:
                    continue
                original = [list(e) for e in ((a,b),(b,c)) if edge_key(*e) in native]
                if original:
                    found.append(dict(stroke=i,axis="x" if u==0 else "y",type="rail_notch",
                                      width=round(width,4),depth=round(depth,4),points=[a,b,c],
                                      native=original,px100=round(depth*100/1024,4)))
    return found


def main():
    cv2.setNumThreads(1)
    rows = subset()
    target=OUT/"reference"
    target.mkdir(exist_ok=True)
    catalog=read(ROOT/"data/catalog.json")["characters"]
    standard=read(ROOT/"input.json")
    fallback=read(ROOT/"order-reference.json")["codes"]
    analysis_hash=sha(Path(__file__).read_bytes())
    todo=[]
    for k in rows:
        p=target/f"{k}.json"
        if p.exists():
            existing=read(p)
            if (existing["glyph_sha256"]==sha((OUT/"glyphs"/f"{k}.json").read_bytes())
                and existing["ink_sha256"]==sha((ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes())
                and existing.get("analysis_sha256")==analysis_hash
                and existing["standard"]==standard[k].get("official")
                and existing["catalog"]==catalog[k]["code"] and existing["alternative"]==fallback.get(k)):
                continue
        todo.append(k)
    kai,heiti=references("".join(todo)) if todo else ({},{})
    for k in todo:
        p=OUT/"glyphs"/f"{k}.json"
        g=read(p)
        native=ROOT/f"data/font-inputs/{ord(k):x}.json"
        ink=read(native)["path"]
        polys=[poly(s) for s in g["strokes"]]
        m=measure_quad(g,kai.get(k),heiti.get(k),polys,catalog[k]["sequence"])
        if k in kai and kai[k] is None:
            m["kai_patch_mismatch"]=True
        ref=dict(glyph_sha256=sha(p.read_bytes()),ink_sha256=sha(native.read_bytes()),
                 analysis_sha256=analysis_hash,
                 standard=standard[k].get("official"),alternative=fallback.get(k),catalog=catalog[k]["code"],
                 quad=m,observations=decide(m),notches=native_notches(g,ink))
        (target/f"{k}.json").write_text(json.dumps(ref,ensure_ascii=False,separators=(",",":")))
    count=Counter()
    for k in rows:
        r=read(target/f"{k}.json")
        for it in r["observations"]:
            count[it["axis"]]+=1
        count["raw_rail"]+=bool(r["notches"])
        count["official"]+=bool(r["standard"])
        count["code_diff"]+=bool(r["standard"] and r["catalog"]!=r["standard"])
    print("比较",len(rows),"更新",len(todo),count)


if __name__=="__main__":
    main()
