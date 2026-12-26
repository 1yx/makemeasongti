"""Inspect residual cases against the original typeface, without QA scores."""
import argparse
from pathlib import Path
from collections import Counter
import subprocess
from shapely.geometry import LineString,Point
from bench.book.review_contrast import save
from bench.book.review_solid import prepare,measure,official
from bench.book.review_rewrite import dense,outline_dense
from bench.book.review_solid_report import reference
from bench.book.review_playback import replay,ink_holes
from bench.book.review_local import describe_local
from bench.book.review_overlap import latest
from bench.book.review_evidence import ROOT,read,sha,poly
from shapely.ops import unary_union


TARGET=ROOT/"review11"
NOTES=Path(__file__).with_name("review_residual_notes.json")
EDIT=Path(__file__).with_name("review_residual_edits.json")


def target_set():
  pending=read(ROOT/'pending2.json')
  skip=set(read(ROOT/'joint-precheck.json'))|set(read(ROOT/'contact-scan.json'))
  alarms={'stroke_ownership','composite_difference','region_bulge','median_points_outside','fragmented_strokes'}
  return {k:sorted(alarms & set(t[5])) for k,t in pending.items() if not t[6] and alarms & set(t[5]) and k not in skip}


def status(q,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="待复核切分与墨迹对照",
        upstream="当前成稿、文津原字、笔顺和参考字体",total=len(q),released=len(q),
        done=done,changed=changed,status=mode,prior_extra=1144,phase="verify",keys=keys[:8]))


def initialize():
    TARGET.mkdir(exist_ok=True,parents=True)
    paths=latest()
    q={k:dict(source=str(paths[k]),source_sha256=sha(paths[k].read_bytes()),alerts=t)
       for k,t in target_set().items()}
    save(TARGET/"queue.json",q)
    status(q,"".join(q))
    return q


def ready(q):
    for k,r in q.items():
        p=Path(r["source"])
        if r["source_sha256"]!=sha(p.read_bytes()):
            raise ValueError(k+" 输入稿变化")
        yield k,(p,None)


def prepare_all(q,table,initial=False,*,TARGET=TARGET,EDIT=EDIT,option="--residual"):
    rows=dict(ready(q))
    prepare(rows,read(EDIT) if not initial and EDIT.is_file() else {},table,TARGET)
    save(TARGET/"boards.json",list(q))
    subprocess.run(["node","bench/book/review_strips.mjs",option],check=True)
    official(rows,TARGET)
    measure(rows,table,TARGET)
    subprocess.run(["node","bench/book/review_canvas.mjs",option],check=True)
    (TARGET/"dense").mkdir(exist_ok=True)
    for k,r in q.items():
        p=TARGET/f"glyphs/{k}.json"
        original=ROOT/f"data/font-inputs/{ord(k):x}.json"
        path=outline_dense(read(original)["path"])
        observed=dense(read(p),path)
        save(TARGET/f"dense/{k}.json",dict(sha256=sha(p.read_bytes()),ink_sha256=sha(original.read_bytes()),
            original=dense(read(r["source"]),path) if sha(p.read_bytes())!=r["source_sha256"] else observed,
            saved=observed))


def diagnostic_ids(k,r):
    """Only old stroke indices locate a view. Stored ranks/decisions are absent."""
    candidates=[r]
    base10=ROOT/"review10/queue.json"
    if base10.exists() and k in read(base10):
        candidates.append(read(base10)[k])
    for row in candidates:
        path=Path(row["source"])
        if sha(path.read_bytes())!=row["source_sha256"]:
            continue
        reports=[]
        rec=ROOT/f"postflight/records/{k}.json"
        if rec.is_file():
            saved=read(rec)
            if saved["sha256"]==row["source_sha256"]:
                reports.append(saved["qa"])
        f=path.parents[1]/f"detail/{k}-qa.json"
        if f.exists():
            qa=read(f)
            if qa["verdict"]["glyph_sha256"]==row["source_sha256"]:
                reports.append(qa)
        for d in reports:
            locators=set(d["verdict"].get("suspect_strokes",[]))
            locators.update(d.get("metrics",{}).get("fragmented_strokes",[]))
            for t in d.get("ownership_checks",[]):
                locators.update(t["strokes"])
            if locators:
                return sorted(locators)
    return []


def panels(q,final=False,*,TARGET=TARGET):
    from engine.quad_audit import references
    from bench.book.review_solid import auxiliary
    colors=["#077464","#7656ca","#af3457","#cd7103","#2075a8"]
    kai,black=references("".join(q))
    more=auxiliary(q)
    hints=read(TARGET/"hints.json") if (TARGET/"hints.json").exists() else {k:diagnostic_ids(k,v) for k,v in q.items()}
    save(TARGET/"hints.json",hints)
    cells=[]
    for row,(k,r) in enumerate(q.items()):
        g=read(TARGET/f"glyphs/{k}.json" if final else r["source"])
        count=len(g["strokes"])
        focus=hints[k] or list(range(1,count+1))
        raw=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        source="楷"
        ref=kai.get(k)
        if not ref:
            name=next((v for v,paths in more[k].items() if len(paths)==count),None)
            if name:
                ref=more[k][name]
                source=name
        slot=row%12
        cell=[f'<g transform="translate({(slot%2)*794} {(slot//2)*205})">',
              f'<rect width="791" height="202" fill="#f6f8f9"/>',
              f'<text x="8" y="17" font-size="14">{k}　第{",".join(map(str,focus))}笔　文津∥落盘轮廓∥中线∥{source if ref else "无同笔样"}∥黑体∥疑点放大</text>']
        def panel(n,ids,w=135,h=160,scale=130/1024,x=69,y=126):
            cell.append(f'<svg x="{n*139+2}" y="30" width="{w}" height="{h}" overflow="hidden">')
            cell.append(f'<rect width="{w}" height="{h}" fill="white"/>')
            cell.append(f'<g transform="translate({x-scale*512} {y}) scale({scale} {-scale})">')
            if n!=3:
                shaded="#1b2b40" if n==0 else "#dce3e8"
                cell.append(f'<path d="{raw}" fill="{shaded}" fill-rule="evenodd"/>')
            if n in (1,5):
                for z,i in enumerate(ids):
                    cell.append(f'<path d="{g["strokes"][i-1]}" fill="{colors[z%len(colors)]}" fill-opacity=".79" fill-rule="evenodd"/>')
            lines=ref if n==3 else g["medians"]
            if n in (2,3,5) and lines:
                for i,m in enumerate(lines,1):
                    if not m:
                        continue
                    if n==5 and i not in ids:
                        continue
                    color=("#ffbf36" if n==5 else colors[ids.index(i)%len(colors)]) if i in ids else "#b9c0c8"
                    pts=" ".join(f"{x1},{y1}" for x1,y1 in m)
                    cell.append(f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="{1.9/scale}"/>')
                    if i in ids:
                        cell.append(f'<circle cx="{m[0][0]}" cy="{m[0][1]}" r="{2.4/scale}" fill="#de482c"/>')
            cell.append("</g></svg>")
        for n in range(4):
            panel(n,focus)
        if k in black:
            cell.append(f'<image x="558" y="35" width="115" height="140" href="data:image/png;base64,{black[k]}"/>')
        a,b,c,d=unary_union([poly(g["strokes"][i-1]) for i in focus]).bounds
        zoom=min(170/(c-a),152/(d-b))
        # Put the larger cutout right of the comparison row.
        panel(5,focus,181,165,zoom,90+(512-(a+c)/2)*zoom,82+(b+d)/2*zoom)
        cells.append("".join(cell)+"</g>")
    paths=[]
    tag="restored" if final else "original"
    for y in range(0,len(cells),12):
        svg=TARGET/f"{tag}-{y//12:02d}.svg"
        body="".join(cells[y:y+12]).replace('translate(794 ','translate(890 ').replace('width="791"','width="887"')
        svg.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="1780" height="1230" font-family="sans-serif">'+body+"</svg>")
        paths.append(str(svg.resolve()))
    subprocess.run(["node","--input-type=module","-e","""
import {chromium} from "playwright";
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1780,height:1230}});
 for(const f of process.argv.slice(1)){
   await page.goto("file://"+f);
   await page.screenshot({path:f.slice(0,-3)+"png"});
 }
}finally{await browser.close()}
""",*paths], check=True)


def generate(q):
    from bench.book.review_restore import rebuild
    from shutil import copyfile
    signed={}
    stage=TARGET/"source"
    stage.mkdir(exist_ok=True)
    for path in [TARGET/"canvas.json",*TARGET.glob("strip-*.png")]:
        if path.is_file() and not (stage/path.name).exists():
            copyfile(path,stage/path.name)
    for i,(k,(p,_)) in enumerate(ready(q),1):
        g=read(p)
        raw=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        proposal,edits=rebuild(g,raw)
        if not edits:
            continue
        repeat,_=rebuild(proposal,raw)
        if proposal!=repeat:
            raise ValueError(k+" 生成再次变化")
        diff={n:dict(path=b,median=v) for n,(a,b,u,v) in enumerate(zip(g["strokes"],
            proposal["strokes"],g["medians"],proposal["medians"],strict=True),1) if (a,u)!=(b,v)}
        signed[k]=dict(base_sha256=q[k]["source_sha256"],changes=diff,proposals=edits,repeat=True)
        status(q,"".join(list(q)[i-1:]),len(q),len(signed))
    save(EDIT,signed)
    print("隔离修订",len(signed),"".join(signed),flush=True)
    return signed


def browser_repeat(*,TARGET=TARGET,option="--residual"):
    path=TARGET/"canvas.json"
    initial=read(path)
    first=sha(path.read_bytes())
    subprocess.run(["node","bench/book/review_canvas.mjs",option],check=True)
    repeat=read(path)
    save(TARGET/"browser.json",dict(first_sha256=first,second_sha256=sha(path.read_bytes()),
        unchanged={k:(v==repeat[k]) for k,v in initial.items()}))
    if repeat!=initial:
        raise ValueError("独立两次画布结果不同")


def report(q,table,*,root=TARGET,edits=EDIT,notes=NOTES,implementation=None,sources=latest):
    if implementation is None:
        from bench.book.review_restore import rebuild as implementation
    rows=dict(ready(q))
    entries=read(edits)
    canvas=read(root/"canvas.json")
    base_canvas=read(root/"source/canvas.json")
    strips=read(root/"strips.json")
    repeated=read(root/"browser.json")
    pages=read(root/"official/pages.json")
    hints=read(root/"hints.json")
    manual=read(notes)
    if rows.keys()!=manual.keys():
        raise ValueError("底稿清单和笔记不一致")
    paths=sources()
    stats=Counter()
    records={}
    for row,(k,(p,_)) in enumerate(rows.items()):
        file=root/f"glyphs/{k}.json"
        g=read(file)
        a=read(p)
        e=read(root/f"evidence/{k}.json")
        exact=read(root/f"dense/{k}.json")
        src=ROOT/f"data/font-inputs/{ord(k):x}.json"
        raw=read(src)["path"]
        assert sha(file.read_bytes())==exact["sha256"]==e["glyph_sha256"]==canvas[k]["glyph_sha256"]
        assert sha(p.read_bytes())==q[k]["source_sha256"]==base_canvas[k]["glyph_sha256"]
        if sha(paths[k].read_bytes()) not in (e["glyph_sha256"],q[k]["source_sha256"]):
            raise ValueError(k+" 父稿已有更新")
        assert sha(src.read_bytes())==exact["ink_sha256"]==e["ink_sha256"]==canvas[k]["ink_sha256"]
        assert len(g["strokes"])==len(e["checks"])==len(table[k]["sequence"])
        strokes=[i for i,(u,v,c,d) in enumerate(zip(a["strokes"],g["strokes"],a["medians"],g["medians"],strict=True),1)
                 if (u,c)!=(v,d)]
        assert sorted(map(int,entries.get(k,{}).get("changes",{})))==strokes
        focus=hints[k] or list(range(1,len(g["strokes"])+1))
        evidence=[f"evidence/{k}.json",f"dense/{k}.json","canvas.json","source/canvas.json","queue.json","browser.json",
                  f"original-{row//12:02d}.png",f"restored-{row//12:02d}.png"]
        evidence.extend(f"{folder}strip-{s:02d}.png" for s in sorted({s[0] for s in strips[k]})
                        for folder in ("","source/"))
        if k in pages:
            evidence.append("official/"+pages[k]["image"])
        assert all((root/f).is_file() for f in evidence)
        before,after=exact["original"],exact["saved"]
        src_diff=before["missing"]+before["extra"]
        dst_diff=after["missing"]+after["extra"]
        peaks=canvas[k]
        events=entries.get(k,{}).get("proposals",[])
        removed=sum(v.get("removed_squares",0)for v in events)
        note=manual[k]
        if removed:
            note+=f"移去{removed}个旧版方形栅格补丁。"
        if strokes:
            note+=f"第{'、'.join(map(str,strokes))}笔有改动。"
        note+=reference(k,pages.get(k),table[k],e)
        note+=f"原墨对称差从{src_diff:.5f}到{dst_diff:.5f}平方单位。"
        note+=f"100像素合成最大覆盖差{peaks['native']['peak']}，4倍采样为{peaks['supersampled']['peak']}。"
        checks=e["checks"]
        profiles={}
        ids=sorted(set(focus+strokes))
        for i in ids:
            info=checks[i-1]
            profiles[i]=dict(trajectory=replay(g["medians"][i-1]),contacts=info["contacts"],outside=info["outside"],
                             clearance=info["end_clear"],exclusive=info["exclusive"],area=info["area"])
            if i in strokes:
                profiles[i]["source_trajectory"]=replay(a["medians"][i-1])
        font=e["notches"]+ink_holes(poly(raw))
        alias={**a,"char":"∎"}
        renamed,_=implementation(alias,raw)
        assert dict(renamed,char=k)==g,k
        stable,_=implementation(g,raw)
        assert stable==g and repeated["unchanged"][k]
        rec=dict(source_sha256=q[k]["source_sha256"],glyph_sha256=e["glyph_sha256"],changed=bool(strokes),
                 changed_strokes=strokes,profiles=profiles,strokes=ids,focus=hints[k],basis=note,evidence=evidence,
                 font_issue=font or None,font_check=dict(original_sha256=e["ink_sha256"],
                    method="对照原字交口、笔画端部和原字自身的微小白孔"),
                 native=peaks["native"],canvas=peaks["supersampled"],observations=e["observations"],
                 source_vector_difference=round(src_diff,6),saved_vector_difference=round(dst_diff,6),
                 replay=dict(browser=repeated["unchanged"][k],geometry_unchanged=stable==g,renamed=dict(renamed,char=k)==g))
        if strokes:
            assert entries[k]["base_sha256"]==q[k]["source_sha256"]
            rec.update(proposals=events,local_geometry=describe_local(a,g,strokes))
        records[k]=rec
        stats.update(dict(glyphs=1,strokes=len(checks),located=len(hints[k]),changed=bool(strokes),
            changed_strokes=len(strokes),removed_squares=removed,removed_from=bool(removed),
            structural_or_median=any(t["kind"]!="复原文津字形" for t in events),
            outside=bool(after["outside"]),loop=any(t["self_cross"] for t in checks),
            multi=any(t["comp"]!=1 or t["holes"] for t in checks),font_issue=bool(font),
            empty=any(t["line"]<=0 for t in checks),ink_improved=src_diff>dst_diff+.0001,
            ink_worse=dst_diff>src_diff+.0001,official=k in pages,kai=bool(e["quad"].get("pairs")),
            auxiliary=bool(e["auxiliary"]),no_paired_reference=not (k in pages or any(z["pairs"]
                for z in e["auxiliary"].values()) or e["quad"].get("pairs"))))
    save(root/"records.json",records)
    save(root/"summary.json",dict(stats,native_peak=max(x["native"]["peak"] for x in canvas.values()),
        worst_ink=max(v["saved_vector_difference"] for v in records.values()),
        supersampled_peak=max(x["supersampled"]["peak"] for x in canvas.values()),
        changed_glyphs="".join(entries),verified_sha=len(rows),
        detail="字符和笔号仅用于列队、核查与存档。候选由原轮廓弧和笔画局部几何生成，换名与再运行结果已逐一核对。独立验收另行进行。contacts是邻笔号、交界长和重叠面积，dense按96分段保留原稿全部小方块。source/是底稿100像素轮廓和画布结果。"))
    print(stats,flush=True)
    print("文津微孔与原生缺口",[(k,r["font_issue"]) for k,r in records.items() if r["font_issue"]])
    return records


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--initialize",action="store_true")
    parser.add_argument("--generate",action="store_true")
    parser.add_argument("--report",action="store_true")
    args=parser.parse_args()
    table=read(ROOT/"data/catalog.json")["characters"]
    q=initialize() if args.initialize else read(TARGET/"queue.json")
    if args.initialize:
        prepare_all(q,table,initial=True)
        panels(q)
    if args.generate:
        generate(q)
        prepare_all(q,table)
        panels(q,True)
        browser_repeat()
    if args.report:
        records=report(q,table)
        status(q,"".join(k for k,r in records.items() if r["changed"]),len(q),
               sum(t["changed"] for t in records.values()),"done")
