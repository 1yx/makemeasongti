"""Inspect possible missing median segments from the actual contours.

The queue supplies only stroke numbers and glyph version information. Neither the
screening metric nor any thresholds are used to edit or sign off these glyphs.
"""
import argparse
from collections import Counter
from pathlib import Path
import subprocess
import json
import math

from shapely.geometry import LineString, Point

from bench.book.current import Inventory
from bench.book.review_board import miniature,emit
from bench.book.review_contrast import save
from bench.book.review_evidence import ROOT,sha,read,poly
from bench.book.review_solid import prepare,official,measure
from bench.book.review_solid_report import reference
from bench.book.review_local import describe_local

TARGET=ROOT/"review7"
EDITS=Path(__file__).with_name("review_median_edits.json")
NOTES=Path(__file__).with_name("review_median_notes.json")


def ready():
    queue=read(TARGET/"queue.json")
    for k,item in queue.items():
        p=Path(item["source"])
        if sha(p.read_bytes())!=item["source_sha256"]:
            raise ValueError(k+" 复核底稿已更新")
        yield k,(p,ROOT/"inspection"/(k+".json"))


def validate_latest():
    latest=Inventory(ROOT.resolve()).candidates()
    queue=read(TARGET/"queue.json")
    for k,item in read(ROOT/"review6/records.json").items():
        if item["changed"] and k in queue:
            latest[k]=ROOT/"review6/glyphs"/(k+".json")
    for k,item in queue.items():
        src=latest[k]
        if src.parents[1].name=="review7":
            continue
        if sha(src.read_bytes())!=item["source_sha256"]:
            raise ValueError(k+" 发现较新底稿 "+str(src))


def prep(rows,table):
    edits=read(EDITS) if EDITS.is_file() else {}
    prepare(rows,edits,table,TARGET)
    queue=read(TARGET/"queue.json")
    save(TARGET/"boards.json",list(rows))
    views=[(k,read(TARGET/f"glyphs/{k}.json"),queue[k]["focus"],"复查") for k in rows]
    miniature(views,"focus",TARGET)
    emit(views,"detail",TARGET)
    official(rows,TARGET)
    measure(rows,table,TARGET)
    for prog in ("canvas","strips"):
        subprocess.run(["node",f"bench/book/review_{prog}.mjs","--median"],check=True)


def residual(part,a,b):
    """Untraced extension from b along the continued a→b tangent in font units."""
    dx,dy=b[0]-a[0],b[1]-a[1]
    d=math.hypot(dx,dy)
    ray=LineString([b,(b[0]+dx*2400/d,b[1]+dy*2400/d)])
    segments=part.intersection(ray)
    contiguous=[item for item in getattr(segments,"geoms",[segments]) if item.distance(Point(b))<.01]
    return round(sum(t.length for t in contiguous),3)


def profile(path,points,kind,ink):
    """Summarise projected span and cap shape, without looking up a character."""
    p=poly(path)
    m=LineString(points)
    vertices=[v for s in getattr(p,"geoms",[p]) for v in s.exterior.coords]
    start,end=points[0],points[-1]
    elbow=max(range(len(points)),key=lambda j:points[j][0])
    turn=points[elbow]
    limits=[]
    for j,axis in enumerate(("x","y")):
        a=min(v[j] for v in vertices)
        b=max(v[j] for v in vertices)
        values=[v[j] for v in points]
        limits.append(dict(axis=axis,piece=[round(a,2),round(b,2)],trace=[min(values),max(values)],
                           margin=[round(min(values)-a,2),round(b-max(values),2)]))
    if kind=="横":
        peak=max(vertices,key=lambda v:v[1])
        label="横收笔上方的峰"
        projection=["x"]
        explanation=f"横从x{start[0]}向右至{end[0]}，笔身左、右余量分别为{limits[0]['margin']}。峰顶位于横身上方"
    elif kind=="竖":
        peak=max(vertices,key=lambda v:v[0])
        label="竖起笔右肩"
        projection=["y"]
        explanation=f"竖沿y{start[1]}向下至{end[1]}，下、上两端投影余量分别为{limits[1]['margin']}。右肩位于竖身起点侧面"
    elif kind=="横撇":
        peak=max(vertices,key=lambda v:v[0])
        label="横撇转角外峰"
        projection=["x","-y"]
        explanation=f"从{tuple(start)}向右写到{tuple(turn)}，再向左下写至{tuple(end)}。最右点在折肩"
    elif kind=="撇":
        peak=max(vertices,key=lambda v:v[0])
        label="短撇起笔右肩"
        projection=["-y"]
        explanation=f"由{tuple(start)}向左下至{tuple(end)}，下、上两端投影余量分别为{limits[1]['margin']}。最右点在撇头"
    else:
        raise ValueError(kind)
    cap=Point(peak)
    on_raw=cap.distance(ink.boundary)
    tails=[residual(p,points[1],start),residual(p,points[-2],end)]
    actual=[round(n,2) for n in peak]
    data=dict(kind=kind,feature=label,extreme=actual,raw_gap=round(on_raw,3),bounds=limits,trace=points,
              axial_axes=projection,extreme_projection=round(m.project(cap,normalized=True),4),
              continuation=tails,outside=round(m.difference(p).length,3))
    remark=f"{explanation}，外缘坐标{actual}距文津原外沿{on_raw:.2f}。沿起收笔切线到本笔边界的余量为{tails}。"
    return data,remark


def report(rows,table):
    queue=read(TARGET/"queue.json")
    edits=read(EDITS) if EDITS.is_file() else {}
    canvas=read(TARGET/"canvas.json")
    strips=read(TARGET/"strips.json")
    pages=read(TARGET/"official/pages.json")
    records={}
    stats=Counter()
    kinds=Counter()
    examples=[]
    for j,(k,(p,q)) in enumerate(rows.items()):
        row=queue[k]
        e=read(TARGET/f"evidence/{k}.json")
        buf=(TARGET/f"glyphs/{k}.json").read_bytes()
        src=ROOT/f"data/font-inputs/{ord(k):x}.json"
        assert sha(buf)==e["glyph_sha256"]==canvas[k]["glyph_sha256"]
        assert sha(src.read_bytes())==e["ink_sha256"]==canvas[k]["ink_sha256"]
        ink=poly(read(src)["path"])
        g=json.loads(buf)
        base=read(p)
        changed=[i for i,(x,y,r,s) in enumerate(zip(g["strokes"],base["strokes"],g["medians"],base["medians"],strict=True),1)
                 if (x,r)!=(y,s)]
        assert sorted(map(int,edits.get(k,{}).get("changes",{})))==changed
        target=row["focus"]
        profiles={}
        proofs=[]
        for i in target:
            kind=table[k]["sequence"][i-1][0]
            d,text=profile(base["strokes"][i-1],base["medians"][i-1],kind,ink)
            profiles[i]=d
            proofs.append(f"第{i}笔"+text)
            kinds[d["feature"]]+=1
            examples.append((k,i,d["feature"],d["raw_gap"],d["continuation"],d["outside"]))
        if changed:
            proofs.append(edits[k]["reason"])
        proofs.append(reference(k,pages.get(k),table[k],e))
        checks=e["checks"]
        outside=sum(t["outside"] for t in checks)
        peak=canvas[k]["supersampled"]["peak"]
        proofs.append(f"并集缺墨{e['missing']}、多墨{e['overflow']}平方单位，中线越界总长{outside:.2f}。100像素四倍采样最大覆盖差{peak}。")
        files=[f"evidence/{k}.json",f"detail-{j//20:02d}.png","canvas.json","queue.json"]
        files.extend(f"strip-{s:02d}.png" for s in sorted({s[0] for s in strips[k]}))
        if k in pages:
            files.append("official/"+pages[k]["image"])
        rec=dict(strokes=sorted(set(target+changed)),focus=target,source_sha256=row["source_sha256"],
                 glyph_sha256=e["glyph_sha256"],changed=bool(changed),changed_strokes=changed,
                 profiles=profiles,basis="".join(proofs),evidence=files,font_issue=e["notches"] or None,
                 font_check=dict(original_sha256=e["ink_sha256"],method="原字边缘与笔画端部和交口对照"),
                 canvas=canvas[k]["supersampled"],observations=e["observations"])
        if changed:
            rec["local_geometry"]=describe_local(base,g,changed)
            rec["revised_profiles"]={i:profile(g["strokes"][i-1],g["medians"][i-1],table[k]["sequence"][i-1][0],ink)[0] for i in set(changed)&set(target)}
        records[k]=rec
        stats.update(dict(glyphs=1,strokes=len(checks),targets=len(target),changed=bool(changed),
                          changed_strokes=len(changed),outside=outside>0,loop=any(t["self_cross"] for t in checks),
                          multi=any(t["comp"]!=1 or t["holes"] for t in checks),ink=max(e["missing"],e["overflow"])>1,
                          official=k in pages,kai=bool(e["quad"].get("pairs")),auxiliary=bool(e["auxiliary"])))
    save(TARGET/"records.json",records)
    save(TARGET/"summary.json",dict(stats,features=kinds,extreme_max_raw_gap=max(t[3] for t in examples),
              longest_end_extension=max(max(t[4]) for t in examples)))
    print(stats,kinds)
    print("端部余量较大",sorted(examples,key=lambda x:-max(x[4]))[:8])
    print("外缘离原字最远",sorted(examples,key=lambda x:-x[3])[:6])


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--prepare",action="store_true")
    ap.add_argument("--report",action="store_true")
    opt=ap.parse_args()
    validate_latest()
    rows=dict(ready())
    table=read(ROOT/"data/catalog.json")["characters"]
    if opt.prepare:
        prep(rows,table)
    if opt.report:
        report(rows,table)


if __name__=="__main__":
    main()
