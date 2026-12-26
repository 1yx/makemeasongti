"""Inspect stroke playback from the actual contours.

The queue supplies only stroke numbers and glyph version information. Neither the
screening metric nor any thresholds are used to edit or sign off these glyphs.
"""
import argparse
from collections import Counter
from pathlib import Path
import subprocess
import json

from shapely.geometry import LineString

from bench.book.current import Inventory
from bench.book.review_board import miniature
from bench.book.review_contrast import save
from bench.book.review_evidence import ROOT,sha,read,poly
from bench.book.review_solid import prepare,official,measure
from bench.book.review_solid_report import reference
from bench.book.review_local import describe_local

TARGET=ROOT/"review8"
EDITS=Path(__file__).with_name("review_playback_edits.json")
NOTES=Path(__file__).with_name("review_playback_notes.json")


def ready():
    queue=read(TARGET/"queue.json")
    for k,item in queue.items():
        p=Path(item["source"])
        if sha(p.read_bytes())!=item["source_sha256"]:
            raise ValueError(k+" 复核底稿已更新")
        yield k,(p,ROOT/"inspection"/(k+".json"))



def latest():
    picks=Inventory(ROOT.resolve()).candidates()
    for batch in ("review6","review7","order5","ownership"):
        file=ROOT/batch/"records.json"
        if not file.exists():
            continue
        for k,t in read(file).items():
            if not t.get("changed"):
                continue
            p=ROOT/batch/f"glyphs/{k}.json"
            if not p.is_file():
                continue
            if sha(p.read_bytes())!=(t.get("draft_sha256") or t.get("glyph_sha256")):
                raise ValueError(f"稿件摘要不同 {k}")
            picks[k]=p
    return picks


def differences():
    paths=latest()
    out=[]
    for k,t in read(TARGET/"queue.json").items():
        current=paths[k]
        if current.parents[1].name=="review8":
            continue
        if sha(current.read_bytes())!=t["source_sha256"]:
            out.append((k,current))
    return out


def suspects():
    """Use QA indices to find panels only, never carry a decision into the report."""
    rows=dict(ready())
    history=read(ROOT/"plan.json")
    original=read(Path(history["source"])/"results.json")
    focus={}
    for k,(p,_) in rows.items():
        known=set()
        for base in (p.parents[1],Path(original[k]["folder"]) if k in original else None,
                     ROOT/"solid",ROOT/"final",ROOT/"drafts",ROOT/"recovered"):
            if not base:
                continue
            q=base/f"detail/{k}-qa.json"
            if q.is_file():
                known.update(read(q).get("verdict",{}).get("suspect_strokes",[]))
        num=len(read(p)["strokes"])
        focus[k]=sorted(i for i in known if 0<i<=num)
    return focus


def prep(rows,table):
    edits=read(EDITS) if EDITS.is_file() else {}
    prepare(rows,edits,table,TARGET)
    save(TARGET/"boards.json",list(rows))
    subprocess.run(["node","bench/book/review_strips.mjs","--playback"],check=True)
    focus=suspects()
    save(TARGET/"hints.json",focus)
    views=[(k,read(TARGET/f"glyphs/{k}.json"),focus[k],"回放") for k in rows if focus[k]]
    miniature(views,"focus",TARGET)
    official(rows,TARGET)
    measure(rows,table,TARGET)
    subprocess.run(["node","bench/book/review_canvas.mjs","--playback"],check=True)


def replay(points):
    """Store the observed turns, independent of any ranking or previous grade."""
    line=LineString(points)
    vertices=list(line.simplify(5, preserve_topology=False).coords)
    legs=[]
    for (x,y),(u,v) in zip(vertices,vertices[1:]):
        legs.append([round(u-x,2),round(v-y,2)])
    return dict(start=points[0],end=points[-1],legs=legs,length=round(line.length,2))


def ink_holes(ink):
    from shapely.geometry import Polygon
    out=[]
    for part in getattr(ink,"geoms",[ink]):
        for ring in part.interiors:
            p=Polygon(ring)
            if p.area <= (1024/100)**2:
                out.append(dict(area=round(p.area,4),
                    box=[round(value,3) for value in p.bounds],
                    kind="文津原字已有的小白孔，面积小于100像素画布的1个像素"))
    return out


def report(rows,table):
    queue=read(TARGET/"queue.json")
    edits=read(EDITS) if EDITS.is_file() else {}
    canvas=read(TARGET/"canvas.json")
    strips=read(TARGET/"strips.json")
    pages=read(TARGET/"official/pages.json")
    hints=read(TARGET/"hints.json")
    notes=read(NOTES)
    if rows.keys()!=notes.keys():
        raise ValueError("逐字笔记与底稿清单不一致")
    records={}
    stats=Counter()
    for k,(p,q) in rows.items():
        row=queue[k]
        e=read(TARGET/f"evidence/{k}.json")
        buf=(TARGET/f"glyphs/{k}.json").read_bytes()
        src=ROOT/f"data/font-inputs/{ord(k):x}.json"
        assert sha(buf)==e["glyph_sha256"]==canvas[k]["glyph_sha256"]
        assert sha(src.read_bytes())==e["ink_sha256"]==canvas[k]["ink_sha256"]
        ink=poly(read(src)["path"])
        g=json.loads(buf)
        base=read(p)
        checks=e["checks"]
        assert len(g["strokes"])==len(table[k]["sequence"])==len(checks)
        changed=[i for i,(x,y,r,s) in enumerate(zip(g["strokes"],base["strokes"],g["medians"],base["medians"],strict=True),1)
                 if (x,r)!=(y,s)]
        assert sorted(map(int,edits.get(k,{}).get("changes",{})))==changed
        focus=hints[k]
        target=sorted(set(focus+changed))
        if not target:
            target=list(range(1,len(checks)+1))
        profiles={}
        for i in target:
            check=checks[i-1]
            profiles[i]=dict(trajectory=replay(g["medians"][i-1]),
                             contacts=check["contacts"],exclusive=check["exclusive"],
                             outside=check["outside"],end_clearance=check["end_clear"])
            if i in changed:
                profiles[i]["source_trajectory"]=replay(base["medians"][i-1])
        proofs=[notes[k]]
        if changed:
            assert row["source_sha256"]==edits[k]["base_sha256"]
            proofs.append(edits[k]["reason"])
        proofs.append(reference(k,pages.get(k),table[k],e))
        outside=sum(t["outside"] for t in checks)
        peak=canvas[k]["supersampled"]["peak"]
        proofs.append(f"并集缺墨{e['missing']}、多墨{e['overflow']}平方单位，中线越界总长{outside:.2f}。100像素四倍采样最大覆盖差{peak}。")
        holes=ink_holes(ink)
        files=[f"evidence/{k}.json","canvas.json","queue.json"]
        files.extend(f"strip-{s:02d}.png" for s in sorted({s[0] for s in strips[k]}))
        if k in pages:
            files.append("official/"+pages[k]["image"])
        rec=dict(strokes=target,focus=focus,source_sha256=row["source_sha256"],
                 glyph_sha256=e["glyph_sha256"],changed=bool(changed),changed_strokes=changed,
                 profiles=profiles,basis="".join(proofs),evidence=files,font_issue=(e["notches"]+holes) or None,
                 font_check=dict(original_sha256=e["ink_sha256"],method="原字交口与笔画端部对照，另列原字的小白孔"),
                 native=canvas[k]["native"],canvas=canvas[k]["supersampled"],observations=e["observations"])
        if changed:
            rec["local_geometry"]=describe_local(base,g,changed)
        records[k]=rec
        stats.update(dict(glyphs=1,strokes=len(checks),hints=len(focus),changed=bool(changed),
                          changed_strokes=len(changed),outside=outside>0,loop=any(t["self_cross"] for t in checks),
                          multi=any(t["comp"]!=1 or t["holes"] for t in checks),ink=max(e["missing"],e["overflow"])>1,
                          empty=any(t["line"]<=0 for t in checks),notches=bool(e["notches"]),small_holes=bool(holes),
                          official=k in pages,kai=bool(e["quad"].get("pairs")),auxiliary=bool(e["auxiliary"]),
                          no_paired_reference=not (k in pages or any(x["pairs"] for x in e["auxiliary"].values()) or e["quad"].get("pairs"))))
    save(TARGET/"records.json",records)
    save(TARGET/"summary.json",dict(stats,native_peak=max(x["native"]["peak"] for x in canvas.values()),
        supersampled_peak=max(x["supersampled"]["peak"] for x in canvas.values()),
        detail="回放复核记录。profiles中轨迹以字形坐标表示，legs为压缩五单位后的分段位移。contacts依次为邻笔号、交界线长度、重叠面积。"))
    print(stats)
    print("原字小白孔",[(k,v["font_issue"]) for k,v in records.items() if v["font_issue"]])
    print("无成对外部对照或官方图",sum(1 for k,v in records.items() if "缺少可用楷体" in v["basis"]))


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--prepare",action="store_true")
    ap.add_argument("--report",action="store_true")
    opt=ap.parse_args()
    print('底稿已更新',differences())
    rows=dict(ready())
    table=read(ROOT/"data/catalog.json")["characters"]
    if opt.prepare:
        prep(rows,table)
    if opt.report:
        report(rows,table)


if __name__=="__main__":
    main()
