"""Report observed features, independently of whether candidates are accepted.

Stage 18 signed historical controls remain immutable. Every trigger is retained
by exact stroke number to prevent a different stroke counting as a hit.
"""
from collections import Counter
from pathlib import Path
from bench.book.review_full_check import ROOT,TARGET,read,write,sha,allowed
from bench.book.review_ragged import scan
from bench.book.review_turns import inspect
from bench.book.review_clean import cleanup
from bench.book.current import stamp,site_tier1

BASE=ROOT/"review18"


def probes():
    core=read(BASE/"controls.json")
    edge=read(BASE/"angles-controls.json")
    origins=Counter(t["origin"]for t in read(ROOT/"contrast/manifest.json")if t["group"]=="confirmed")
    totals={}
    detail={}
    for group,rows in core.items():
        detail[group]={}
        tests={key:Counter() for key in ("raster_and_return","outline_and_median_angles","union")}
        for k,r in rows.items():
            assert r["glyph_sha256"]==edge[group][k]["glyph_sha256"]
            path=Path(r["path"])
            assert allowed(path) and sha(path.read_bytes())==r["glyph_sha256"]
            target=set(r["focus"])
            a={t["stroke"]for t in r["observations"]}
            b={t["stroke"]for t in edge[group][k]["observations"]}
            detail[group][k]=dict(glyph_sha256=r["glyph_sha256"],targets=sorted(target),
                raster_and_return=sorted(a),outline_and_median_angles=sorted(b),located=sorted(target&(a|b)),
                missed=sorted(target-(a|b)),unrelated=sorted((a|b)-target))
            for counts,which in zip(tests.values(),(a,b,a|b),strict=True):
                counts.update(dict(glyphs=1,strokes=r["stroke_count"],targets=len(target),
                   any_marker=int(bool(which)),marked_strokes=len(which),target_strokes=len(which&target),
                   target_glyphs=int(bool(which&target)),unrelated_only=int(bool(which)and not(which&target)),
                   missed_targets=len(target-which)))
        totals[group]=tests
    write(TARGET/"historical-markers.json",detail)
    write(TARGET/"historical-counts.json",dict(origin=origins,observations=totals,
        scope="仅用于定位。不同被标笔不计作驳回目标笔。两种观察均不决定合格或驳回。"))
    print("历史样本",sum(origins.values()),totals["rejected"]["union"],totals["confirmed"]["union"],flush=True)


def verify():
    site=ROOT.resolve().parents[3]/"build"/"site-manifest.json"
    members=site_tier1(site,stamp(site))
    seen=set()
    reports={}
    by_case={}
    for batch in range(17,21):
        directory=ROOT/f"review{batch}"
        records=read(directory/"records.json")
        queue=read(directory/"queue.json")
        canvas=read(directory/"canvas.json")
        source=read(directory/"source/canvas.json")
        browser=read(directory/"browser.json")
        assert browser["first_sha256"]==browser["second_sha256"]==sha((directory/"canvas.json").read_bytes())
        totals=Counter()
        for k,r in records.items():
            p=Path(queue[k]["source"])
            dst=directory/f"glyphs/{k}.json"
            assert allowed(p)and sha(p.read_bytes())==r["source_sha256"]==source[k]["glyph_sha256"]
            assert sha(dst.read_bytes())==r["glyph_sha256"]==canvas[k]["glyph_sha256"]
            assert browser["unchanged"][k]
            left=read(p)
            right=read(dst)
            original=r["source_vector_difference"]
            final=r["saved_vector_difference"]
            details=read(directory/f"dense/{k}.json")
            assert abs(original-(details["original"]["missing"]+details["original"]["extra"]))<.00001
            assert abs(final-(details["saved"]["missing"]+details["saved"]["extra"]))<.00001
            totals["checked"]+=1
            if not r["changed"]:
                continue
            if k in seen:
                raise ValueError("重复字"+k)
            seen.add(k)
            changed=[]
            for i,(u,v,m,n)in enumerate(zip(left["strokes"],right["strokes"],left["medians"],right["medians"],strict=True),1):
                if u==v and m==n:
                    continue
                changed.append(i)
                totals["contour_only"if m==n else "median_only"if u==v else "both"]+=1
                totals["only_cells"]+=int(u!=v and cleanup(u)[0]==cleanup(v)[0] and m==n)
            totals.update(dict(updated=1,strokes=len(changed),improved=int(original-final>.0001),
                    worse=int(final-original>.0001),same=int(abs(final-original)<=.0001),on_site=int(k in members)))
            assert changed==r["changed_strokes"]
            by_case[k]=dict(batch=batch,source_sha256=r["source_sha256"],glyph_sha256=r["glyph_sha256"],
                            changed=changed,source_area=original,saved_area=final,site=k in members)
        reports[batch]=dict(**totals,site=[k for k,r in records.items()if r["changed"]and k in members])
    combined=sum((Counter({k:v for k,v in reports[z].items()if k!="site"})for z in (18,19,20)),Counter())
    write(TARGET/"version-report.json",dict(records=by_case,batches=reports,combined_18_20=combined))
    print("稿件",reports,combined,flush=True)


def refreshed_markers():
    raster=read(BASE/"observations.json")
    angles=read(BASE/"angles.json")
    full=read(TARGET/"scan-inputs.json")
    counts=Counter()
    changed={}
    for k,t in full.items():
        prev=raster.get(k)
        if prev and all(prev[e]==t[e]for e in ("glyph_sha256","ink_sha256")):
            main,turn=prev,angles[k]
        else:
            main=scan(Path(t["path"]),k)
            turn=inspect(k,t)
            changed[k]=dict(stage="input",raster=main,angles=turn)
        assert main["glyph_sha256"]==turn["glyph_sha256"]==t["glyph_sha256"]
        counts.update(v["kind"]for v in main["observations"]+turn["observations"])
    write(TARGET/"marker-deltas.json",changed)
    write(TARGET/"marker-counts.json",dict(checked=len(full),reused=len(full)-len(changed),redrawn=len(changed),counts=counts,
        scope="全表输入快照。复用时须成稿和原字双版本一致，仅按笔号记录观察，不判定通过。"))
    print("输入重测",len(changed),counts,flush=True)


if __name__=="__main__":
    probes()
    verify()
    refreshed_markers()
