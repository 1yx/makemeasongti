"""Gather and measure median alerts from the independent audit.

Read the original audit to locate candidates. Each new observation comes from the
saved contours and medians, the font outline or an independent reference.
"""
from collections import Counter
from pathlib import Path
import json
import subprocess

import cv2
from shapely.geometry import Point, LineString

from bench.book.review_board import emit, miniature
from bench.book.review_evidence import ROOT, SNAP, assess, historic, read, sha, poly
from bench.book.review_reference import native_notches
from engine.quad_audit import references, measure_quad, decide


TARGET=ROOT/"review2"
KINDS={"中线漏段","中线越界","中线共走","中线回折交叉"}


def members():
    snapshot=read(SNAP/"results.json")
    for file in sorted((ROOT/"audit").glob("*.json")):
        k=file.stem
        src=snapshot.get(k)
        if src and src["state"]!="通过":
            continue
        report=read(file)
        labels={t[0] for t in report["issues"]}
        if not labels.intersection(KINDS) or "规范笔位" in labels:
            continue
        folder=Path(src["folder"]) if src else ROOT/"final"
        path=folder/f"glyphs/{k}.json"
        if sha(path.read_bytes())!=report["sha256"]:
            raise ValueError(f"原稿与预查摘要不同 {k} {path}")
        yield k,(report,path)


def straight_observation(g,i,name,ink):
    """Longitudinal span, transverse extreme, and real source support."""
    p=poly(g["strokes"][i-1])
    m=g["medians"][i-1]
    axis=0 if name=="横" else 1
    span=[p.bounds[axis],p.bounds[axis+2]]
    main=sorted([m[0][axis],m[-1][axis]])
    dx=main[0]-span[0],span[1]-main[1]
    trace=LineString(m)
    far=max(p.exterior.coords,key=lambda q:Point(q).distance(trace))
    edge=Point(far).distance(ink.boundary)
    edge_axis=abs(far[1-axis]-sum(x[1-axis] for x in m)/len(m))
    label="横向" if axis==0 else "纵向"
    where="右端三角肩" if axis==0 else "上端起笔挑肩"
    support=f"远点距原字外缘{edge:.3f}单位"
    text=(f"第{i}笔{name}的{label}轮廓范围为{span[0]:.2f}至{span[1]:.2f}，"
          f"中线覆盖{main[0]:.2f}至{main[1]:.2f}，两端差分别为{dx[0]:.2f}和{dx[1]:.2f}单位。"
          f"离中线最远的是{where}({far[0]:.2f},{far[1]:.2f})，横截面方向相差{edge_axis:.2f}单位，{support}。")
    return text,dict(stroke=i,span=span,axial=main,residual=dx,tip=far,source_distance=edge,transverse=edge_axis)


def main():
    cv2.setNumThreads(1)
    rows=dict(members())
    edits=read(Path(__file__).with_name("review_second_edits.json"))
    manual=read(Path(__file__).with_name("review_second_observations.json"))
    catalog=read(ROOT/"data/catalog.json")["characters"]
    standards=read(ROOT/"input.json")
    codes=read(ROOT/"order-reference.json")["codes"]
    target=TARGET/"glyphs"
    target.mkdir(exist_ok=True,parents=True)
    (TARGET/"evidence").mkdir(exist_ok=True)
    groups=[]
    full=[]
    for k,(alert,src) in rows.items():
        raw=src.read_bytes()
        g=json.loads(raw)
        ids={t[1] for t in alert["issues"] if t[0] in KINDS}
        if k in edits:
            if edits[k]["base_sha256"]!=sha(raw):
                raise ValueError(f"稿件已变 {k}")
            for n,item in edits[k]["changes"].items():
                i=int(n)-1
                g["strokes"][i],g["medians"][i]=item["path"],item["median"]
                ids.add(i+1)
            raw=json.dumps(g,ensure_ascii=False,separators=(",",":")).encode()
        if k!=g["char"] or not len(g["strokes"])==len(g["medians"])==len(catalog[k]["sequence"]):
            raise ValueError(f"字头或笔数异常 {k}")
        (target/f"{k}.json").write_bytes(raw)
        groups.append((k,g,sorted(ids),"疑笔"))
        full.append((k,g,list(range(1,len(g["strokes"])+1)),"全字"))
    emit(groups,"detail",TARGET)
    miniature(full,"all",TARGET)
    subprocess.run(["node","bench/book/review_canvas.mjs","--second"],check=True)
    canvas=read(TARGET/"canvas.json")
    kai,heiti=references("".join(rows))
    records={}
    count=Counter()
    for k,(alert,src) in rows.items():
        path=target/f"{k}.json"
        g=read(path)
        seq=catalog[k]["sequence"]
        native=ROOT/f"data/font-inputs/{ord(k):x}.json"
        ink=read(native)["path"]
        outline=poly(ink)
        archive,tag=historic(k)
        old=read(archive) if archive else None
        evidence=assess(g,outline,old)
        trace=evidence["checks"]
        quad=measure_quad(g,kai.get(k),heiti.get(k),[poly(s) for s in g["strokes"]],seq)
        notes=decide(quad)
        standard=standards[k].get("official") or codes.get(k)
        if standard!=catalog[k]["code"] or not standard or len(standard)!=len(seq):
            notes.append(dict(axis="order",detail="字典笔类码与规范或补充参考不符"))
        glyph_sha=sha(path.read_bytes())
        source_sha=sha(native.read_bytes())
        if canvas[k]["glyph_sha256"]!=glyph_sha or canvas[k]["ink_sha256"]!=source_sha:
            raise ValueError(f"画布摘要不符 {k}")
        ids=sorted({t[1] for t in alert["issues"] if t[0] in KINDS})
        reasons=[]
        axes=[]
        if k in edits:
            reasons.append(edits[k]["reason"])
            ids=sorted(set(ids)|{int(i) for i in edits[k]["changes"]})
        else:
            for i in ids:
                if seq[i-1][0] in ("横","竖"):
                    comment,m=straight_observation(g,i,seq[i-1][0],outline)
                    reasons.append(comment)
                    axes.append(m)
                else:
                    notes.append(dict(axis="review",detail=f"第{i}笔需检查折段"))
        for i in ids:
            stroke=trace[i-1]
            line=g["medians"][i-1]
            p1,p2=tuple(round(v,2) for v in line[0]),tuple(round(v,2) for v in line[-1])
            contacts="、".join(str(c[0]) for c in stroke["contacts"])
            contact_note=f"，与第{contacts}笔接触" if contacts else ""
            reasons.append(f"第{i}笔由{p1}至{p2}{contact_note}。")
        missing=evidence["missing"]
        overflow=evidence["overflow"]
        outside=round(sum(t["outside"] for t in trace),3)
        loops=[t["stroke"] for t in trace if t["self_cross"]]
        reasons.append(f"笔画并集相对原字缺墨{missing}、多墨{overflow}平方单位。全字中线越界长度{outside}，自交{len(loops)}笔。")
        origin="规范" if standards[k].get("official") else "补充"
        matches=sum(t["stroke"]==t["ref"] for t in quad["pairs"])
        if quad["pairs"]:
            reasons.append(f"{origin}笔顺码{standard}，楷体同号配对{matches}/{len(seq)}。")
        else:
            reasons.append(f"{origin}笔顺码{standard}，无楷体中线数据。")
        note=manual.get(k)
        if note:
            if note["source_sha256"]!=glyph_sha or note["page"]!=alert.get("page"):
                raise ValueError(f"规范图对照稿已变化 {k}")
            reasons.append(note["note"])
        font=native_notches(g,ink)
        evidence.update(original_sha256=alert["sha256"],glyph_sha256=glyph_sha,ink_sha256=source_sha,
                        archive=str(archive) if archive else None,archive_kind=tag,origin=str(src),
                        quad=quad,axes=axes,code=standard,alerts=alert["issues"])
        evidence_file=TARGET/f"evidence/{k}.json"
        evidence_file.write_text(json.dumps(evidence,ensure_ascii=False,separators=(",",":")))
        records[k]=dict(strokes=ids,basis="".join(reasons),changed=k in edits,
                        source_sha256=alert["sha256"],glyph_sha256=glyph_sha,font_issue=font or None,
                        font_check=dict(original_sha256=source_sha,method="直线笔缘内凹且至少一侧斜边与原字一致"),
                        observations=notes,canvas=canvas[k]["supersampled"],
                        evidence=[f"evidence/{k}.json","canvas.json"]+([note["image"]] if note else []))
        count.update(dict(changed=k in edits,strokes=len(seq),outside=outside>0,loop=bool(loops),
                          multi=any(t["comp"]>1 or t["holes"] for t in trace),
                          missing=max(missing,overflow)>1,reference_notes=bool(notes),font=bool(font)))
    tmp=TARGET/"records.tmp"
    tmp.write_text(json.dumps(records,ensure_ascii=False,indent=1)+"\n")
    tmp.replace(TARGET/"records.json")
    print(len(records),count)


if __name__=="__main__":
    main()
