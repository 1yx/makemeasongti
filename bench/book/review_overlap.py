"""Cross-check paired stroke ends against saved contours, not segmentation scores."""
from collections import Counter
from pathlib import Path
import argparse
import json
import subprocess

from shapely.geometry import LineString,Point
from shapely.ops import nearest_points

from bench.book.current import Inventory
from bench.book.review_contrast import save
from bench.book.review_evidence import ROOT,read,sha,poly
from bench.book.review_solid import prepare,official,measure
from bench.book.review_solid_report import reference
from bench.book.review_playback import replay,ink_holes
from bench.book.review_local import describe_local,box

TARGET=ROOT/"review9"
EDITS=Path(__file__).with_name("review_overlap_edits.json")
NOTES=Path(__file__).with_name("review_overlap_notes.json")


def ready():
    for k,row in read(TARGET/"queue.json").items():
        p=Path(row["source"])
        if sha(p.read_bytes())!=row["source_sha256"]:
            raise ValueError(k+" 字稿版本变化")
        yield k,(p,None)


def latest():
    return Inventory(ROOT.resolve()).candidates()


def differences():
    rows=read(TARGET/"queue.json")
    paths=latest()
    return [(k,str(paths[k])) for k,t in rows.items()
            if paths[k].parent.parent.name!="review9" and sha(paths[k].read_bytes())!=t["source_sha256"]]


def location(a,b):
    area=a.intersection(b)
    if area.is_empty:
        p,q=nearest_points(a,b)
        x=(p.x+q.x)/2
        y=(p.y+q.y)/2
        d=196
    else:
        x,y=area.centroid.coords[0]
        x0,y0,x1,y1=area.bounds
        d=max(196,1.5*(x1-x0),1.5*(y1-y0))
    return x,y,d


def panels(rows,table,source,*,alternate=None,TARGET=TARGET):
    queue=read(TARGET/"queue.json") if alternate is None else alternate
    views=[]
    for k,(p,_) in rows.items():
        if k not in queue:
            continue
        g=read(p if source else TARGET/f"glyphs/{k}.json")
        ink=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        seq=table[k]["sequence"]
        for a,b in queue[k]["pairs"]:
            i,j=a-1,b-1
            x,y,d=location(*(poly(g["strokes"][u]) for u in (i,j)))
            w,h=740,145
            n=len(views)%12
            item=[f'<g transform="translate({w*(n%2)} {h*(n//2)})">']
            item.append(f'<rect x="3" y="2" width="{w-6}" height="{h-5}" fill="#f2f5f7"/>')
            item.append(f'<text x="8" y="18" font-size="15">{k}　{a} {seq[i][0]}　{b} {seq[j][0]}　交界中心({round(x)},{round(y)})　局部宽{round(d)}单位</text>')
            for slot,ids in enumerate([(),(i,),(j,),(i,j),(i,),(j,),(i,j)]):
                close=slot>=4
                scale=(100/d if close else 100/1024)
                ox=50-x*scale if close else 0
                oy=50+y*scale if close else 90
                item.append(f'<svg x="{slot*105+5}" y="29" width="100" height="100" overflow="hidden"><rect width="100" height="100" fill="white"/>')
                item.append(f'<g transform="translate({ox} {oy}) scale({scale} {-scale})">')
                bg="#26354d" if not ids else "#d6dce2"
                item.append(f'<path d="{ink}" fill="{bg}" fill-rule="evenodd"/>')
                for z in ids:
                    path=g["strokes"][z]
                    shade="#008374" if z==i else "#a14487"
                    item.append(f'<path d="{path}" fill="{shade}" fill-opacity=".85" fill-rule="evenodd" style="mix-blend-mode:multiply"/>')
                for z in ids:
                    pts=g["medians"][z]
                    coords=" ".join(f"{tx},{ty}" for tx,ty in pts)
                    item.append(f'<polyline points="{coords}" stroke="#ffc85c" stroke-width="{1.3/scale}" fill="none"/>')
                    item.append(f'<circle cx="{pts[0][0]}" cy="{pts[0][1]}" r="{2.1/scale}" fill="#e94728"/>')
                item.append("</g></svg>")
            views.append("".join(item)+"</g>")
    files=[]
    for j in range(0,len(views),12):
        tag="before" if source else "after"
        if alternate is not None:
            tag="repair-"+tag
        dest=TARGET/f"{tag}-{j//12:02d}.svg"
        dest.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="1480" height="870" style="font-family:sans-serif">'+
                        "".join(views[j:j+12])+'</svg>')
        files.append(str(dest.resolve()))
    subprocess.run(["node","--input-type=module","-e","""
import { chromium } from "playwright";
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1480,height:870}});
 for (const p of process.argv.slice(1)){
  await page.goto("file://"+p);
  await page.screenshot({path:p.slice(0,-3)+"png"});
 }
}finally{await browser.close()}
""",*files],check=True)


def prep(rows,table):
    prepare(rows,read(EDITS) if EDITS.is_file() else {},table,TARGET)
    queue=read(TARGET/"queue.json")
    hints={k:sorted({i for t in v["pairs"] for i in t}) for k,v in queue.items()}
    save(TARGET/"hints.json",hints)
    save(TARGET/"boards.json",list(rows))
    panels(rows,table,True)
    if EDITS.is_file():
        panels(rows,table,False)
        extra={k:dict(pairs=list(dict.fromkeys(tuple(t["pair"]) for t in x["proposals"])))
               for k,x in read(EDITS).items()}
        panels(rows,table,True,alternate=extra)
        panels(rows,table,False,alternate=extra)
    subprocess.run(["node","bench/book/review_strips.mjs","--overlap"],check=True)
    official(rows,TARGET)
    measure(rows,table,TARGET)
    subprocess.run(["node","bench/book/review_canvas.mjs","--overlap"],check=True)


def generate(rows,table):
    from bench.book.review_join import on_neighbors
    queue=read(TARGET/"queue.json")
    edits={}
    inputs=[]
    for k,(src,_) in rows.items():
        original=read(src)
        changes,observations=on_neighbors(original,queue[k]["pairs"])
        if not changes:
            continue
        record=dict(base_sha256=queue[k]["source_sha256"],changes={},proposals=observations)
        for i,path in changes.items():
            old=original["medians"][i-1]
            bits=poly(path)
            record["changes"][str(i)]=dict(path=path,median=old)
            before=poly(original["strokes"][i-1])
            # Recenter when the changed shoulder affected the line or a
            # through stroke had a false notch. Keep untouched spans otherwise.
            if (not bits.covers(LineString(old)) or bits.symmetric_difference(before).area>=130
                or LineString(old).distance(bits.symmetric_difference(before))<3):
                inputs.append([k,i,path,table[k]["sequence"][i-1][0],old])
        edits[k]=record
    recentered=subprocess.check_output(["node","--input-type=module","-e","""
import fs from "node:fs";
import {outlineMedianForStroke,outlineMedian} from "./geometry/outline-median.mjs";
const data=JSON.parse(fs.readFileSync(0,'utf8'));
console.log(JSON.stringify(data.map(([k,i,p,n,prev])=>{
  const b=outlineMedianForStroke(p,n,prev);
  return [k,i,b.line||outlineMedian(p,n).points];
})));
"""],input=json.dumps(inputs).encode())
    for k,i,pts in json.loads(recentered):
        if not pts:
            raise ValueError(k+" 无法恢复中线 "+str(i))
        item=edits[k]["changes"][str(i)]
        line=LineString(pts)
        inside=poly(item["path"])
        if inside.covers(line) and line.is_simple:
            item["median"]=pts
        elif not inside.covers(LineString(item["median"])):
            raise ValueError(k+" 候选越界 "+str(i))
    for k,note in edits.items():
        print(k,"、".join(note["changes"]),[x["kind"] for x in note["proposals"]])
    save(EDITS,edits)


def relation(g,pair):
    i,j=(n-1 for n in pair)
    a,b=(poly(g["strokes"][n]) for n in (i,j))
    u,v=(LineString(g["medians"][n]) for n in (i,j))
    common=a.intersection(b)
    point=(common.centroid if not common.is_empty
           else LineString(nearest_points(a,b)).centroid)
    def trend(line):
        s=line.project(point)
        r=min(18,line.length*.3)
        p=line.interpolate(max(0,s-r))
        q=line.interpolate(min(line.length,s+r))
        return dict(vector=[round(q.x-p.x,3),round(q.y-p.y,3)],
                    position=round(s/line.length,3),
                    gap=round(line.distance(point),3))
    return dict(shared_area=round(common.area,3),shared_box=box(common),
                center=[round(point.x,2),round(point.y,2)],
                common_edge=round((a.boundary&b.boundary).length,3),
                median_distance=round(u.distance(v),3),intersect=u.intersects(v),
                traces=[trend(u),trend(v)])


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
        assert set(notes[k])=={f"{i}-{j}" for i,j in row["pairs"]}
        proofs=[]
        pairs=[]
        pair_files=[]
        for pair in row["pairs"]:
            i,j=pair
            s=notes[k][f"{i}-{j}"]
            measured=relation(g,pair)
            old=relation(base,pair)
            view=stats["pairs"]//12
            stats["pairs"]+=1
            pair_files.extend(f"{label}-{view:02d}.png" for label in ("before","after"))
            item=dict(pair=pair,original=s,saved=measured,source=old,
                      panel=view,slot=(stats["pairs"]-1)%12)
            pairs.append(item)
            proofs.append(f"第{i}、{j}笔。{s}落盘两笔交叠{measured['shared_area']}平方单位，"
                          f"共边{measured['common_edge']}单位，两条轨迹最近距离{measured['median_distance']}单位。")
        if changed:
            assert row["source_sha256"]==edits[k]["base_sha256"]
            proofs.append(f"修订第{'、'.join(map(str,changed))}笔。")
            relocated={}
            for ij in dict.fromkeys(tuple(t["pair"]) for t in edits[k]["proposals"]):
                slot=stats["edited_pairs"]
                stats["edited_pairs"]+=1
                relocated[ij]=(slot//12,slot%12)
                pair_files.extend(f"repair-{label}-{slot//12:02d}.png" for label in ("before","after"))
            for prop in edits[k]["proposals"]:
                i,j=prop["pair"]
                prop["view"]=relocated[(i,j)]
                if prop["pair"] in row["pairs"]:
                    continue
                pairs.append(dict(pair=[i,j],source=relation(base,[i,j]),
                                  saved=relation(g,[i,j]),extra=True))
                stats["neighbor_pairs"]+=1
        proofs.append(reference(k,pages.get(k),table[k],e))
        outside=sum(t["outside"] for t in checks)
        peak=canvas[k]["supersampled"]["peak"]
        proofs.append(f"并集缺墨{e['missing']}、多墨{e['overflow']}平方单位，中线越界总长{outside:.2f}。100像素四倍采样最大覆盖差{peak}。")
        holes=ink_holes(ink)
        files=[f"evidence/{k}.json","canvas.json","queue.json",*dict.fromkeys(pair_files)]
        files.extend(f"strip-{s:02d}.png" for s in sorted({s[0] for s in strips[k]}))
        if k in pages:
            files.append("official/"+pages[k]["image"])
        rec=dict(pairs=pairs,strokes=target,focus=focus,source_sha256=row["source_sha256"],
                 glyph_sha256=e["glyph_sha256"],changed=bool(changed),changed_strokes=changed,
                 profiles=profiles,basis="".join(proofs),evidence=files,font_issue=(e["notches"]+holes) or None,
                 font_check=dict(original_sha256=e["ink_sha256"],method="原字交口与笔画端部对照，另列原字的小白孔"),
                 native=canvas[k]["native"],canvas=canvas[k]["supersampled"],observations=e["observations"])
        if changed:
            rec["local_geometry"]=describe_local(base,g,changed)
            rec["proposals"]=edits[k]["proposals"]
        assert all((TARGET/path).is_file() for path in files)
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
        detail="交界复核记录，留待独立验收。pairs 中 source 与 saved 分别为底稿和候选实测值，traces 按局部轨迹在交叠重心最近点的两侧各取至多18单位，vector 为行笔方向，position 为该点占轨迹总弧长的比例，gap 为到重心的距离。panel 和 slot 从0开始。profiles中轨迹以字形坐标表示，legs为压缩五单位后的分段位移。contacts依次为邻笔号、交界线长度、重叠面积。"))
    print(stats)
    print("原字小白孔",[(k,v["font_issue"]) for k,v in records.items() if v["font_issue"]])
    print("无成对外部对照或官方图",sum(1 for k,v in records.items() if "缺少可用楷体" in v["basis"]))


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--propose",action="store_true")
    ap.add_argument("--prepare",action="store_true")
    ap.add_argument("--report",action="store_true")
    opt=ap.parse_args()
    print('底稿已更新',differences())
    rows=dict(ready())
    table=read(ROOT/"data/catalog.json")["characters"]
    if opt.propose:
        generate(rows,table)
    if opt.prepare:
        prep(rows,table)
    if opt.report:
        report(rows,table)


if __name__=="__main__":
    main()
