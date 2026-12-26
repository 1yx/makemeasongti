"""Compare passive browser changes with the current stroke set and original ink.

The postflight record supplies paths and hashes, never a grade. Only isolated
copies in this round can be changed. Replays are retained to check stability.
"""
import argparse
from collections import Counter
import json
import math
import os
from pathlib import Path
import shutil
import subprocess

from shapely.geometry import Polygon,LineString,Point
from shapely.ops import unary_union
from bench.book.artifacts import file_key
from bench.book.review_contrast import save
from bench.book.review_evidence import ROOT,read,sha,poly,assess
from bench.book.review_overlap import latest
from bench.book.review_solid import measure,official
from bench.book.review_solid_report import reference
from bench.book.review_local import box,describe_local
from bench.book.review_playback import replay,ink_holes

TARGET=ROOT/"review10"
NOTES=Path(__file__).with_name("review_rewrite_notes.json")


def status(queue,keys,done,changed,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="浏览器重写前后复查",
        upstream="成稿、原墨及首次浏览器复验副本",total=len(queue),released=len(queue),
        done=done,changed=changed,status=mode,prior_extra=1092,phase="verify",keys=keys[:8]))


def changed(a,b):
    r={}
    for key in ("strokes","medians"):
        r[key]=[i for i,(x,y) in enumerate(zip(a[key],b[key],strict=True),1) if x!=y]
    r["focus"]=sorted(set(r["strokes"]+r["medians"]))
    return r


def find():
    paths=latest()
    queue={}
    skip=[]
    for rec in sorted((ROOT/"postflight/records").glob("*.json")):
        data=read(rec)
        if not data["complete"] or data["unchanged"]:
            continue
        k=rec.stem if len(rec.stem)==1 else chr(int(rec.stem[1:],16))
        assert rec.name==file_key(k)+".json"
        p=paths[k]
        if p.parents[1].resolve()==TARGET.resolve():
            continue
        if sha(p.read_bytes())!=data["sha256"]:
            skip.append(k)
            continue
        before=read(p)
        trial=ROOT/"postflight"/data["folder"]
        test=trial/"glyphs"/(k+".json")
        after=read(test)
        detail=trial/"detail"/(k+".json")
        check=detail.with_name(k+"-check.json")
        assert sha(detail.read_bytes())==data["source_detail_sha256"]
        assert read(check)["sha256"]==data["sha256"]
        assert before["char"]==after["char"]==k
        queue[k]=dict(source=str(p),source_sha256=data["sha256"],
            mutated=str(test),mutated_sha256=sha(test.read_bytes()),
            source_detail=str(detail),source_check=str(check),
            check_sha256=sha(check.read_bytes()),detail_sha256=sha(detail.read_bytes()),
            record_sha256=sha(rec.read_bytes()),**changed(before,after))
    print("匹配当前稿",len(queue),"旧版本另计","".join(skip))
    return queue


def initialize():
    for name in ("glyphs","evidence","official","comparison","earlier/glyphs","mutated/glyphs"):
        (TARGET/name).mkdir(exist_ok=True,parents=True)
    q=find()
    save(TARGET/"queue.json",q)
    save(TARGET/"boards.json",list(q))
    save(TARGET/"hints.json",{k:r["focus"] for k,r in q.items()})
    status(q,"".join(q),0,0)
    for k,row in q.items():
        for folder,name in (("earlier","source"),("mutated","mutated")):
            path=TARGET/f"{folder}/glyphs/{k}.json"
            shutil.copyfile(row[name],path)
            assert sha(path.read_bytes())==row[name+"_sha256"]
    return q


def exact_path(path):
    """Count every tiny rectangle that ordinary contour flattening omits."""
    import re
    pieces=path.split("M")[1:]
    part=poly("M"+pieces[0])
    chips=[]
    for piece in pieces[1:]:
        sub=poly("M"+piece)
        if sub.is_empty:
            coords=[tuple(map(float,xy)) for xy in re.findall(
                r"(-?[\d.]+(?:[eE][+-]?\d+)?)\s+(-?[\d.]+(?:[eE][+-]?\d+)?)",piece)]
            sub=Polygon(coords)
            if not sub.is_valid:
                sub=sub.buffer(0)
        part=part.symmetric_difference(sub)
        chips.append(sub)
    return part,chips


def observed(a,b,include):
    tree=[]
    for i in include:
        j=i-1
        x,y=a["strokes"][j],b["strokes"][j]
        p,q=exact_path(x),exact_path(y)
        u,v=a["medians"][j],b["medians"][j]
        px,py=p[0],q[0]
        first=lambda s:s.split(" M ")[0].strip().rstrip(" Z").split()
        rec=dict(stroke=i,path=x!=y,trajectory=u!=v,
            control_nodes_unchanged=first(x)==first(y),
            loops_before=len(p[1]),loops_after=len(q[1]),removed_area=round((px-py).area,5),
            added_area=round((py-px).area,5),delta_bounds=box(px.symmetric_difference(py)))
        extra=q[1][len(p[1]):]
        if extra:
            rec["patches"]=[dict(area=round(chip.area,5),box=box(chip),
                               edge_gap=round(px.boundary.distance(chip),4)) for chip in extra]
        if u!=v:
            rec.update(source_ends=[u[0],u[-1]],target_ends=[v[0],v[-1]],
                inside_unchanged=u[1:-1]==v[1:-1],
                shift=[round(math.dist(u[n],v[n]),4) for n in (0,-1)],
                clearance_before=[round(Point(u[n]).distance(px.boundary),4) for n in (0,-1)],
                clearance_after=[round(Point(v[n]).distance(py.boundary),4) for n in (0,-1)])
        tree.append(rec)
    return tree


def body(g,ink):
    shape=[exact_path(p)[0] for p in g["strokes"]]
    cover=unary_union(shape)
    return dict(missing=round((ink-cover).area,5),extra=round((cover-ink).area,5),
                outside=[round(LineString(pts).difference(p).length,5)
                     for pts,p in zip(g["medians"],shape,strict=True)])


def compare(q):
    for k,row in q.items():
        src=read(row["source"])
        alt=read(row["mutated"])
        raw=ROOT/f"data/font-inputs/{ord(k):x}.json"
        ink=poly(read(raw)["path"])
        results=dict(char=k,source_sha256=row["source_sha256"],test_sha256=row["mutated_sha256"],
                     font_sha256=sha(raw.read_bytes()),observations=observed(src,alt,row["focus"]),
                     before=body(src,ink),after=body(alt,ink))
        save(TARGET/f"comparison/{k}.json",results)
        changes=results["observations"]
        missing=[r for r in changes if not r["control_nodes_unchanged"]]
        patches=[p for t in changes for p in t.get("patches",[])]
        lines={r["stroke"]:r["shift"] for r in changes if r["trajectory"]}
        print(k,"笔",row["focus"],"变主轮廓",len(missing),"附片",len(patches),
              "移动",lines if lines else "-", "笔外",round(sum(results["after"]["outside"]),2))


def ready(q):
    for k,row in q.items():
        for key in ("source","mutated"):
            if sha(Path(row[key]).read_bytes())!=row[key+"_sha256"]:
                raise ValueError(k+" 输入稿件已改变")
        yield k,(Path(row["source"]),Path(row["mutated"]))


def stats(q):
    for tag in ("earlier","mutated",""):
        controls=["--rewrite",tag]
        subprocess.run(["node","bench/book/review_canvas.mjs",*controls],check=True)
    for tag in ("earlier","mutated",""):
        subprocess.run(["node","bench/book/review_strips.mjs","--rewrite",tag],check=True)


def sync(q):
    """Check source freshness explicitly. Preserve the list of replaced drafts."""
    newer=find()
    prior={}
    for k,old in q.items():
        if k not in newer:
            raise ValueError(k+" 等待新复验")
        row=newer[k]
        if old["source_sha256"]==row["source_sha256"]:
            continue
        prior[k]=dict(previous=old,source_change=changed(read(old["source"]),read(row["source"])))
        print("换底稿",k,prior[k]["source_change"])
    if prior:
        save(TARGET/"previous.json",prior)
    q.update(newer)
    save(TARGET/"queue.json",q)
    save(TARGET/"boards.json",list(q))
    save(TARGET/"hints.json",{k:r["focus"] for k,r in q.items()})
    for folder,name in (("earlier","source"),("mutated","mutated")):
        save(TARGET/folder/"boards.json",list(q))
        for k,row in q.items():
            path=TARGET/f"{folder}/glyphs/{k}.json"
            shutil.copyfile(row[name],path)
            assert sha(path.read_bytes())==row[name+"_sha256"]
    return q


def prepare(q,table):
    from bench.book.review_clean import revise
    from bench.book.review_rewrite_panels import plates
    records={}
    rows=dict(ready(q))
    for k,(p,_) in rows.items():
        g=read(p)
        raw=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        out,notes=revise(g,raw,q[k]["focus"])
        again,repeat=revise(out,raw,q[k]["focus"])
        if again!=out:
            print("二次几何变化",k,repeat.keys())
        trial=body(out,poly(raw))
        records[k]=dict(changes=notes,repeat_clean=again==out,measure=trial)
        path=TARGET/f"glyphs/{k}.json"
        tmp=path.with_suffix(".tmp")
        tmp.write_bytes(p.read_bytes() if not notes else
                        json.dumps(out,ensure_ascii=False,separators=(",",":")).encode())
        tmp.replace(path)
        records[k]["glyph_sha256"]=sha(path.read_bytes())
    save(TARGET/"proposals.json",records)
    updated="".join(k for k,t in records.items() if t["changes"])
    status(q,updated,len(set(q)&set(read(NOTES))),len(updated))
    print("变动字",updated,flush=True)
    compare(q)
    plates(q,table)
    official(rows,TARGET)
    measure(rows,table,TARGET)
    stats(q)
    shutil.copyfile(TARGET/"canvas.json",TARGET/"canvas-first.json")
    subprocess.run(["node","bench/book/review_canvas.mjs","--rewrite"],check=True)
    print("画布可重复",read(TARGET/"canvas.json")==read(TARGET/"canvas-first.json"),flush=True)


def repeat_browser(q):
    """Run the actual browser program twice on copies, without consuming QA."""
    from bench.book.independent import inspect
    versions={str(f):sha((ROOT/f).read_bytes()) for f in [
        "engine/verify.mjs","geometry/geometry.js","geometry/pixel-patches.mjs"]}
    prior=TARGET.resolve()
    stats={k:dict(glyph_sha256=sha((prior/f"glyphs/{k}.json").read_bytes())) for k in q}
    for n in (1,2):
        d=TARGET.resolve()/f"replay-{n}"
        (d/"detail").mkdir(exist_ok=True,parents=True)
        (d/"glyphs").mkdir(exist_ok=True,parents=True)
        home=Path.cwd()
        try:
            os.chdir(ROOT)
            for k,row in q.items():
                src=home/row["source_detail"]
                if sha(src.read_bytes())!=row["detail_sha256"]:
                    raise ValueError(k+" 原始切分记录已变化")
                shutil.copyfile(src,d/f"detail/{k}.json")
                draft=d/f"glyphs/{k}.json"
                shutil.copyfile(prior/f"glyphs/{k}.json",draft)
                check=inspect(k,draft)
                assert check["sha256"]==sha(draft.read_bytes())
                save(d/f"detail/{k}-check.json",check)
            env=dict(os.environ,OUTPUT=str(d))
            with (d/"browser.log").open("w") as log:
                subprocess.run(["node","engine/verify.mjs","".join(q)],env=env,
                               stdout=log,stderr=log,check=True)
        finally:
            os.chdir(home)
        for k,row in q.items():
            assert (d/f"detail/{k}-qa.json").is_file()
            path=d/f"glyphs/{k}.json"
            a,b=read(prior/f"glyphs/{k}.json"),read(path)
            delta=changed(a,b)
            obs=observed(a,b,delta["focus"])
            stats[k][str(n)]=dict(unchanged=a==b,glyph_sha256=sha(path.read_bytes()),
                changes=delta,details=obs)
        print("浏览器重放",n,"发生变化","".join(k for k,v in stats.items() if not v[str(n)]["unchanged"]),flush=True)
        prior=d
    for f,h in versions.items():
        assert h==sha((ROOT/f).read_bytes()),"复演期间程序更新"
    for k,v in stats.items():
        assert v["glyph_sha256"]==sha((TARGET/f"glyphs/{k}.json").read_bytes())
    save(TARGET/"replay.json",dict(program=versions,rows=stats))


def outline_dense(path,steps=96):
    """Sample each quadratic more densely than the cut engine and include all loops."""
    import re
    shape=Polygon()
    for piece in path.split("M")[1:]:
        points=[]
        for op,nums in re.findall(r"([MLQC])([^MLQCZ]+)","M"+piece):
            v=list(map(float,nums.split()))
            end=(v[-2],v[-1])
            if op in "ML":
                points.append(end)
                continue
            prev=points[-1]
            for t in range(1,steps+1):
                x=t/steps
                u=1-x
                if op=="Q":
                    pt=tuple(u*u*prev[j]+2*x*u*v[j]+x*x*end[j] for j in (0,1))
                else:
                    pt=tuple(u**3*prev[j]+3*x*u*u*v[j]+3*u*x*x*v[j+2]+x**3*end[j] for j in (0,1))
                points.append(pt)
        if len(points)>2:
            shape=shape.symmetric_difference(Polygon(points).buffer(0))
    return shape


def dense(g,ink):
    paths=[outline_dense(path) for path in g["strokes"]]
    total=unary_union(paths)
    missing=ink-total
    extra=total-ink
    out=[(i,round(LineString(m).difference(p).length,6))
         for i,(m,p) in enumerate(zip(g["medians"],paths,strict=True),1) if not p.covers(LineString(m))]
    def summary(area):
        parts=[(round(p.area,6),box(p))for p in getattr(area,"geoms",[area]) if p.area>.01]
        return sorted(parts,reverse=True)
    return dict(missing=round(missing.area,6),extra=round(extra.area,6),
                missing_parts=summary(missing),extra_parts=summary(extra),outside=out)


def exact_reports(q):
    for k,row in q.items():
        src=ROOT/f"data/font-inputs/{ord(k):x}.json"
        raw=read(src)["path"]
        ink=outline_dense(raw)
        entries={}
        for tag,file in (("source",row["source"]),("browser",row["mutated"]),
                         ("saved",TARGET/f"glyphs/{k}.json")):
            entries[tag]=dict(sha256=sha(Path(file).read_bytes()),**dense(read(file),ink))
        detail=TARGET/"dense"
        detail.mkdir(exist_ok=True)
        save(detail/f"{k}.json",dict(ink_sha256=sha(src.read_bytes()),quadratic_steps=96,**entries))
        err=[round(v["missing"]+v["extra"],4) for v in entries.values()]
        if err[-1]>err[0]+.01 or err[-1]>.5 or entries["saved"]["outside"]:
            print("细分核对",k,err,entries["saved"]["outside"])


def report(q,table):
    edits=read(TARGET/"proposals.json")
    browser=read(TARGET/"replay.json")["rows"]
    prev=read(TARGET/"earlier/canvas.json")
    alt=read(TARGET/"mutated/canvas.json")
    canvas=read(TARGET/"canvas.json")
    again=read(TARGET/"canvas-first.json")
    boards=read(TARGET/"plates.json")
    strips=read(TARGET/"strips.json")
    pages=read(TARGET/"official/pages.json")
    notes=read(NOTES)
    records={}
    stats=Counter()
    for k,(p,trial) in ready(q):
        row=q[k]
        src=read(p)
        proposal=edits[k]
        e=read(TARGET/f"evidence/{k}.json")
        data=read(TARGET/f"comparison/{k}.json")
        measured=read(TARGET/f"dense/{k}.json")
        raw=TARGET/f"glyphs/{k}.json"
        g=read(raw)
        ink=ROOT/f"data/font-inputs/{ord(k):x}.json"
        h=sha(raw.read_bytes())
        assert h==e["glyph_sha256"]==canvas[k]["glyph_sha256"]==browser[k]["glyph_sha256"]
        assert h==proposal["glyph_sha256"]==measured["saved"]["sha256"]
        assert sha(ink.read_bytes())==e["ink_sha256"]==measured["ink_sha256"]==data["font_sha256"]
        assert all(t[k]["ink_sha256"]==e["ink_sha256"] for t in (canvas,prev,alt))
        assert sha(p.read_bytes())==prev[k]["glyph_sha256"]==data["source_sha256"]==measured["source"]["sha256"]
        assert sha(trial.read_bytes())==alt[k]["glyph_sha256"]==data["test_sha256"]==measured["browser"]["sha256"]
        assert len(g["strokes"])==len(g["medians"])==len(table[k]["sequence"])==len(e["checks"])
        modifications=changed(g,src)["focus"]
        assert sorted(map(int,proposal["changes"]))==modifications
        focus=sorted(set(modifications+row["focus"]))
        profiles={i:dict(trajectory=replay(g["medians"][i-1]),contacts=e["checks"][i-1]["contacts"],
                  outside=e["checks"][i-1]["outside"],extent=e["checks"][i-1]["extents"]) for i in focus}
        obs=data["observations"]
        added=[patch for t in obs for patch in t.get("patches",[])]
        shifts=[t for t in obs if t["trajectory"]]
        corners=[round(p["area"],4) for p in added]
        assert all(t["control_nodes_unchanged"] for t in obs)
        assert all(c in (1,.0625) for c in corners)
        assert all(t["inside_unchanged"] for t in shifts)
        restored=sum(len(j["restored_arcs"]) for j in proposal["changes"].values())
        deleted=sum(j["removed_squares"] for j in proposal["changes"].values())
        inward=sum(1 for j in proposal["changes"].values() if j["terminal"])
        diff=[round(measured[t]["missing"]+measured[t]["extra"],5) for t in ("source","browser","saved")]
        files=[f"comparison/{k}.json",f"dense/{k}.json",f"evidence/{k}.json","queue.json",
               "proposals.json","replay.json","earlier/canvas.json","mutated/canvas.json",
               "canvas.json","canvas-first.json"]
        files.extend(f"paired-{n:02d}.png" for n in sorted({t[1] for t in boards[k]}))
        files.extend(f"{pre}strip-{n:02d}.png" for pre in ("earlier/","mutated/","")
                     for n in sorted({t[0] for t in strips[k]}))
        if k in pages:
            files.append("official/"+pages[k]["image"])
        assert all((TARGET/path).is_file() for path in files)
        text=[notes[k]]
        if added:
            text.append(f"浏览器对原稿追加{len(added)}个边长不超过1单位的小方块，主轮廓和中线不变。")
        if shifts:
            labels="、".join(str(t["stroke"]) for t in shifts)
            text.append(f"浏览器对原稿移动第{labels}笔收笔点，均约1单位，未改中段。")
        text.append(f"以每段曲线96等分、包含全部小方块复测，底稿、浏览器副本、候选与文津原字的缺墨加溢墨依次为{diff}平方单位。")
        if restored:
            text.append(f"按逐点重合的文津轨迹还原{restored}段二次曲线。")
        if deleted:
            text.append(f"去除旧稿中已有的{deleted}个独立小方格。")
        if inward:
            text.append(f"{inward}个收笔端到边缘小于整数坐标舍入半对角线，沿末段内移1单位，起点与转折保持。")
        if not modifications:
            text.append("保留底稿原文件。")
        text.append(f"100像素原生与四倍采样的最大单像素覆盖差为{canvas[k]['native']['peak']}和{canvas[k]['supersampled']['peak']}。")
        text.append(reference(k,pages.get(k),table[k],e))
        repeated=dict(readonly=canvas[k]==again[k],geometry=proposal["repeat_clean"],
                      legacy_first=browser[k]["1"]["unchanged"],legacy_second=browser[k]["2"]["unchanged"])
        if not repeated["legacy_first"]:
            text.append("旧复验程序仍会改写隔离副本，详见replay.json。")
        holes=ink_holes(poly(read(ink)["path"]))
        entry=dict(source_sha256=row["source_sha256"],glyph_sha256=h,mutated_sha256=row["mutated_sha256"],
           original_sha256=e["ink_sha256"],strokes=focus,focus=row["focus"],changed=bool(modifications),
           changed_strokes=modifications,profiles=profiles,source_canvas=prev[k],browser_canvas=alt[k],
           native=canvas[k]["native"],canvas=canvas[k]["supersampled"],basis="".join(text),
           idempotence=repeated,observed=dict(added_squares=len(added),moved_endpoints=len(shifts)),
           contour_area_errors=diff,evidence=files,font_issue=(e["notches"]+holes) or None,
           font_check=dict(original_sha256=e["ink_sha256"],method="查原笔缘、交口和小白孔"),
           status="待独立复核")
        if modifications:
            entry["local_geometry"]=describe_local(src,g,modifications)
            entry["proposals"]=proposal["changes"]
        records[k]=entry
        stats.update(dict(glyphs=1,strokes=len(g["strokes"]),focus=len(row["focus"]),
            changed=bool(modifications),changed_strokes=len(modifications),
            browser_only_squares=bool(added and not shifts),browser_only_endpoints=bool(shifts and not added),
            appended_squares=len(added),moved_ends=len(shifts),restored_arcs=restored,restored_glyphs=restored>0,
            removed_squares=deleted,unpatched_glyphs=deleted>0,inset=inward,original_area_improved=diff[2]<diff[0],
            original_area_worse=diff[2]>diff[0],browser_area_worse=diff[1]>diff[0],
            legacy_mutated=not repeated["legacy_first"],legacy_second_mutated=not repeated["legacy_second"],
            readonly_mutated=not repeated["readonly"],geometry_mutated=not repeated["geometry"],
            outside=bool(measured["saved"]["outside"]),loops=any(t["self_cross"] for t in e["checks"]),
            multi=any(t["comp"]!=1 or t["holes"] for t in e["checks"]),font_issue=bool(entry["font_issue"]),
            official=k in pages,kai=bool(e["quad"].get("pairs")),auxiliary=bool(e["auxiliary"]),
            no_paired_reference=not(k in pages or any(s["pairs"] for s in e["auxiliary"].values()) or e["quad"].get("pairs"))))
    stats=dict(stats,
        native_peak=max(canvas[k]["native"]["peak"] for k in q),
        supersampled_peak=max(canvas[k]["supersampled"]["peak"] for k in q),
        area_over_one_unit={k:r["contour_area_errors"][2]for k,r in records.items() if r["contour_area_errors"][2]>1},
        square_side_units=[.25,1],
        comparison="contour_area_errors 依次列原稿、被动改写和提交成稿的缺墨加溢墨，单位为1024字框的平方单位。"
            "idempotence 中 readonly 对两遍100像素及4倍采样的读数、签名作比较，geometry 对候选几何处理重复执行比较。"
            "legacy_first 表示旧程序在副本上首次执行是否保持稿件，legacy_second 比较首次与第二次改写的副本。")
    print(stats)
    save(TARGET/"summary.json",stats)
    save(TARGET/"records.json",records)
    status(q,"".join(k for k,r in records.items() if r["changed"]),len(q),stats["changed"],"done")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--initialize",action="store_true")
    parser.add_argument("--sync",action="store_true")
    parser.add_argument("--prepare",action="store_true")
    parser.add_argument("--repeat-browser",action="store_true")
    parser.add_argument("--report",action="store_true")
    args=parser.parse_args()
    q=initialize() if args.initialize else read(TARGET/"queue.json")
    table=read(ROOT/"data/catalog.json")["characters"]
    if args.sync:
        q=sync(q)
    if args.prepare:
        prepare(q,table)
    if args.repeat_browser:
        repeat_browser(q)
    if args.report:
        exact_reports(q)
        report(q,table)


if __name__=="__main__":
    main()
