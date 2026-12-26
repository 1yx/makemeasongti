"""Publish draft revisions with provenance and geometry, never accept a draft.

Run from the workspace root after draft_candidates.py and draft_edit.py.
The old segmentation decision is still present, marked as historical. The
authoritative QA digest is the one written *after* browser corrections.
"""
from pathlib import Path
from collections import Counter
import os
import sys
import json

from draft_edit import bind, digest, edits, BOOK, DATA, OUT, read, save, source
from bench.book.review_reference import native_notches
from engine.outlines import shape, parse
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union
from shapely import get_parts
from bench.book.independent import mask
import numpy as np


def copy_file(path, to):
    if to.is_file() and digest(path)==digest(to):
        return
    to.parent.mkdir(exist_ok=True,parents=True)
    tmp=to.with_suffix('.publishing')
    tmp.write_bytes(path.read_bytes())
    tmp.replace(to)


def observe(g, native, labels, code):
    ink=shape(parse(native))
    paths=[shape(parse(p)) for p in g["strokes"]]
    assert len(paths)==len(labels)==len(g["medians"])
    union=unary_union(paths)
    delta=mask([native])-mask(g["strokes"])
    shown=[int((delta>=160).sum()),int((delta<=-160).sum())]
    gaps=[round(ink.difference(union).area,3),round(union.difference(ink).area,3)]
    alerts=[]
    items=[]
    if len(code)!=len(paths):
        alerts.append(["笔数",0,len(code),len(paths)])
    if any(shown):
        alerts.append(["缺墨或多墨",0,*shown])
    for i,(part,line,n) in enumerate(zip(paths,g["medians"],labels),1):
        assert not part.is_empty and len(line)>1
        ls=LineString(line)
        outside=ls.difference(part).length
        x0,y0,x1,y1=part.bounds
        a,b,c,d=ls.bounds
        span=max(x1-x0,y1-y0)
        gap=max(a-x0,b-y0,x1-c,y1-d)
        dx,dy=np.subtract(line[-1],line[0]).astype(float).tolist()
        record=dict(stroke=i,name=n,start=line[0],end=line[-1],bounds=list(part.bounds),
                    length=round(ls.length,3),gap=round(gap,2),
                    outside=round(outside,3),parts=len(list(get_parts(part))))
        items.append(record)
        if outside>3 or not ls.is_simple:
            alerts.append(["中线越界或自交",i,round(outside,2)])
        if gap>max(54,span*.31) or ls.length<.42*span:
            alerts.append(["中线短",i,round(gap,2)])
        if (n=="横" and (dx<1 or abs(dy)>max(32,abs(dx)*.6)) or
            n=="竖" and (dy>-1 or abs(dx)>max(25,abs(dy)*.55)) or
            "撇"==n and (dy>2 or dx>4) or
            "捺"==n and (dy>2 or dx<1) or
            n=="平撇" and (dx>1 or dy>4) or
            n=="提" and (dx<1 or dy<-4) or
            n=="点" and dy>6):
            alerts.append(["方向",i,n,round(dx),round(dy)])
        parts=sorted([p.area for p in get_parts(part)], reverse=True)
        if len(parts)>1 and parts[1]>60:
            alerts.append(["分片",i,round(parts[1],2)])
        if (n=="竖" and x1-x0>max(160,.9*(y1-y0)) or
            n=="横" and y1-y0>max(108,.55*(x1-x0))):
            alerts.append(["横竖支线",i,n,round(x1-x0),round(y1-y0)])
        for j,p in enumerate(paths[:i-1],1):
            if p.intersects(part):
                ratio=p.intersection(part).area/min(part.area,p.area)
                if ratio>.43:
                    alerts.append(["重叠",i,j,round(ratio,3)])
    native_holes=[]
    for component in get_parts(ink):
        for ring in component.interiors:
            h=Polygon(ring)
            if h.area*(100/1024)**2 >= 1.0:continue
            touches=[i for i,s in enumerate(paths,1) if s.distance(h)<.05]
            if len(touches)<2:continue
            native_holes.append(dict(kind="原字微小内孔",stroke=touches[0],
                strokes=touches,bounds=list(h.bounds),area=round(h.area,4),
                area_px100=round(h.area*(100/1024)**2,4),
                source_contour=[list(p)for p in ring.simplify(.1).coords]))
    return dict(display_delta=shown,area_delta=gaps,rows=items,observations=alerts,
                native_holes=native_holes)


def publish(chars=None,folder_override=None):
    bind()
    rows=edits()
    inventory=read(BOOK/"input.json")
    codes=read(BOOK/"order-reference.json")["codes"]
    catalog=read(DATA/"catalog.json")["characters"]
    bound=read(OUT/"bound.json")
    records=read(OUT/"records.json") if (OUT/"records.json").exists() else {}
    stats=Counter()
    for k,path in source().items():
        if chars and k not in chars:continue
        old=read(path/'detail'/f'{k}.json')
        folder=folder_override or OUT/('fixed' if k in rows else 'pass0')
        target=folder/'glyphs'/f'{k}.json'
        check=folder/'detail'/f'{k}-check.json'
        qa=folder/'detail'/f'{k}-qa.json'
        detail=folder/'detail'/f'{k}.json'
        if not all(v.exists() for v in (target,check,qa,detail)):
            stats["待生成"]+=1
            continue
        q=read(qa)
        sha=digest(target)
        if "quad_checks" not in q or q["verdict"]["glyph_sha256"]!=sha:
            stats["待验算"]+=1
            continue
        d=read(detail)
        if k in rows and d['candidate_evidence']['record']!=rows[k]:
            stats["待修订"]+=1
            continue
        assert old["outline_gate"]==d["outline_gate"]
        g=read(target)
        assert g["char"]==k
        ink=read(DATA/f'font-inputs/{ord(k):x}.json')["path"]
        code=inventory[k]["official"] or codes[k]
        all_names=d["names"]
        active=observe(g,ink,all_names,code)
        active.update(glyph_sha256=sha,source=bound[k],code=code,
                      catalog_code=catalog[k]["code"],
                      font_issue=(native_notches(g,ink) or [])+active['native_holes'] or None)
        active["comparison"]=q["quad_checks"]["issues"]
        if code!=catalog[k]["code"]:
            active["observations"].append(["字表编码差异",0,catalog[k]["code"],code])
        changed=[i for i,(a,b) in enumerate(zip(old["review_outlines"],d["review_outlines"]),1) if a!=b]
        median=d.get("manual_medians",{})
        changed_medians=sorted(map(int,median.get("changes",{})))
        ids=set(changed)
        ids.update(changed_medians)
        ids.update(o['stroke'] for o in old["outline_gate"]["checks"] if o["reason"])
        ids.update(q['verdict']['suspect_strokes'])
        ids.update(o[1] for o in active['observations'] if o[1])
        basis=[]
        if k in rows:basis.append(rows[k]["basis"])
        elif old.get("review_source_sha256"):basis.append("复查落盘重切稿，保留原始轮廓和中线。")
        else:basis.append("沿用原切分候选的单一连通笔缘，重建各笔中线。")
        if median:basis.append(median["basis"])
        missing,excess=active["display_delta"]
        basis.append(f"文津原字与成稿按100像素对照，缺墨{missing}、多墨{excess}像素。")
        org="规范表" if inventory[k]["official"] else "补充表"
        basis.append(f"{org}笔顺{code}，成稿{len(all_names)}笔。")
        if active["native_holes"]:
            basis.append("文津原字交笔处有不足一像素的小内孔，保留原墨迹，见原字坐标。")
        if len(active["font_issue"] or [])>len(active["native_holes"]):
            basis.append("原字体直边已有微小缺口，坐标见字形证据。")
        stats.update(glyphs=1,edits=int(bool(changed)),font_issues=int(bool(active["font_issue"])))
        for f in (target,detail,check,qa):
            copy_file(f,OUT/f.relative_to(folder))
        save(OUT/f'evidence/{k}.json',active)
        records[k]=dict(basis=''.join(basis),strokes=sorted(ids),changed=bool(changed or changed_medians),
                        changed_medians=changed_medians,
                        changed_paths=changed,glyph_sha256=sha,source_sha256=bound[k]["detail"],
                        font_issue=active["font_issue"],font_check=dict(original_sha256=bound[k]['font']),
                        source_state="重切成稿" if old.get("review_source_sha256") else "切分待复核",qa_complete=True,finalized=True,
                        historical_check_sha256=read(check)["verdict"]["glyph_sha256"],
                        display_delta=active["display_delta"],observations=active["observations"],
                        comparison=active['comparison'],evidence=[f'evidence/{k}.json',f'detail/{k}-qa.json'])
        if old.get("review_source_sha256"):
            records[k]["source_glyph_sha256"]=old["review_source_sha256"]
    save(OUT/"records.json",records)
    print("本次",dict(stats),"已发布",len(records),"几何待核",dict(Counter(o[0] for v in records.values() for o in v["observations"])))


if __name__=="__main__":
    publish(sys.argv[1] if len(sys.argv)>1 else None)
