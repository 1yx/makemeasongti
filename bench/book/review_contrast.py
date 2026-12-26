"""Compare signed historical rejections with current files, with no pass/fail."""
from pathlib import Path
import argparse
import json
import subprocess
from collections import Counter

from bench.book.current import Inventory
from bench.book.review_evidence import ROOT, read, sha, assess, poly
from bench.book.review_solid import prepare, measure, official
from bench.book.review_local import describe_local, box
from bench.book.review_board import miniature
from bench.book.review_solid_report import reference
from shapely.geometry import LineString

TARGET=ROOT/"review6"
EDITS=Path(__file__).with_name("review_contrast_edits.json")
NOTES=Path(__file__).with_name("review_contrast_notes.json")


def rejected():
    cases={row["char"]:row for row in read(ROOT/"contrast/manifest.json") if row["group"]=="rejected"}
    for k,row in cases.items():
        if sha((ROOT/row["file"]).read_bytes())!=row["sha256"]:
            raise ValueError("驳回稿摘要变化 "+k)
    return cases


def ready():
    # Inventory only locates newer files. Do not consume the upstream decisions.
    paths=Inventory(ROOT.resolve()).candidates()
    for k,row in rejected().items():
        p=paths[k]
        if p.parents[1].resolve()==TARGET.resolve():
            p=Path(read(TARGET/"versions.json")[k]["source"])
        yield k,(p,ROOT/row["file"])


def save(path,data):
    tmp=path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data,ensure_ascii=False,indent=1)+"\n")
    tmp.replace(path)


def describe_strokes(g,ink):
    e=assess(g,ink)
    for r,m,path in zip(e["checks"],g["medians"],g["strokes"],strict=True):
        r["bounds"]=box(poly(path))
        r["line_bounds"]=box(LineString(m))
        r["ends"]=[m[0],m[-1]]
    return e


def analyse(rows,table):
    cases=rejected()
    versions={}
    for k,(p,q) in rows.items():
        latest=read(p)
        old=read(q)
        focus=cases[k]["focus"]
        raw=ROOT/f"data/font-inputs/{ord(k):x}.json"
        src=poly(read(raw)["path"])
        output=TARGET/"comparison"/(k+".json")
        output.parent.mkdir(exist_ok=True,parents=True)
        versions[k]=dict(source=str(p),source_sha256=sha(p.read_bytes()),rejected=str(q),rejected_sha256=sha(q.read_bytes()),
                         ink_sha256=sha(raw.read_bytes()),focus=focus)
        if output.is_file() and read(output)["versions"]==versions[k]:
            continue
        record={"versions":versions[k],"rejected":describe_strokes(old,src),"current":describe_strokes(latest,src)}
        n=len(table[k]["sequence"])
        assert n==len(latest["strokes"])==len(old["strokes"])
        record["geometry"]=describe_local(old,latest,list(range(1,n+1)))
        save(output,record)
    save(TARGET/"versions.json",versions)
    save(TARGET/"boards.json",list(rows))


def prepare_all(rows,table):
    edits=read(EDITS) if EDITS.is_file() else {}
    prepare(rows,edits,table,TARGET)
    analyse(rows,table)
    official(rows,TARGET)
    measure(rows,table,TARGET)
    for prog in ("canvas","strips"):
        subprocess.run(["node",f"bench/book/review_{prog}.mjs","--contrast"],check=True)
    cases=rejected()
    miniature([(k,read(TARGET/f"glyphs/{k}.json"),cases[k]["focus"] or list(range(1,len(table[k]["sequence"])+1)),"目标") for k in rows],"focus",TARGET)


def report(rows,table,limit):
    version=read(TARGET/"versions.json")
    notes=read(NOTES)
    edits=read(EDITS) if EDITS.is_file() else {}
    strips=read(TARGET/"strips.json")
    pages=read(TARGET/"official/pages.json")
    canvas=read(TARGET/"canvas.json")
    stats=Counter()
    conditions=Counter()
    kinds=Counter()
    items={}
    for num,(k,(p,q)) in enumerate(rows.items()):
        if num>=limit:
            break
        output=TARGET/f"glyphs/{k}.json"
        checksum=sha(output.read_bytes())
        src=sha(p.read_bytes())
        e=read(TARGET/f"evidence/{k}.json")
        compare=read(TARGET/f"comparison/{k}.json")
        assert version[k]==compare["versions"] and src==version[k]["source_sha256"],k
        assert checksum==e["glyph_sha256"]==canvas[k]["glyph_sha256"],k
        assert e["ink_sha256"]==canvas[k]["ink_sha256"]==version[k]["ink_sha256"]==sha((ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes())
        g=read(output)
        base=read(p)
        changed=[i for i,(x,y,u,v) in enumerate(zip(g["strokes"],base["strokes"],g["medians"],base["medians"],strict=True),1) if (x,u)!=(y,v)]
        assert sorted(map(int,edits.get(k,{}).get("changes",{})))==changed,k
        if changed:
            assert edits[k]["base_sha256"]==src
        focus=version[k]["focus"]
        positions=[0] if not focus else focus
        labels=notes[k]
        assert sorted(map(int,labels))==positions,k
        descriptions=[]
        for i in positions:
            label,old,latest=labels[str(i)]
            if not i:
                resolution="历史未标笔号"
            elif label=="未重现":
                resolution="缺少单笔旧错证据"
            elif i in changed:
                resolution="现稿仍有疑问，另交修订"
            else:
                resolution="所述旧异常在现稿未重现"
            descriptions.append(dict(stroke=i or None,issue=label,rejected=old,current=latest,resolution=resolution))
            if i:
                conditions[resolution]+=1
                kinds[label]+=1
            stats["targets"]+=int(i>0)
        basis="".join((("第"+str(r["stroke"])+"笔") if r["stroke"] else "历史记录未标笔号。")+"旧稿"+r["rejected"]+"，现稿"+r["current"]+"。" for r in descriptions)
        if changed:
            basis+=edits[k]["reason"]
        basis+=reference(k,pages.get(k),table[k],e)
        lines=e["checks"]
        outside=sum(r["outside"] for r in lines)
        loops=sum(r["self_cross"] for r in lines)
        multi=sum(r["comp"]!=1 or r["holes"] for r in lines)
        peak=canvas[k]["supersampled"]["peak"]
        basis+=f"复测并集缺墨{e['missing']}、多墨{e['overflow']}平方单位，中线越界总长{outside:.2f}。100像素四倍采样最大覆盖差{peak}。"
        files=[f"comparison/{k}.json",f"evidence/{k}.json","canvas.json"]
        files.extend(f"strip-{t:02d}.png" for t in sorted({s[0] for s in strips[k]}))
        if k in pages:
            files.append("official/"+pages[k]["image"])
        items[k]=dict(basis=basis,strokes=sorted(set(focus+changed)),changed=bool(changed),changed_strokes=changed,
                      source_sha256=src,glyph_sha256=checksum,rejected_sha256=version[k]["rejected_sha256"],focus=focus,
                      findings=descriptions,evidence=files,font_issue=e["notches"] or None,
                      font_check=dict(original_sha256=version[k]["ink_sha256"],method="核对原字中实际存在的相邻凹边"),
                      canvas=canvas[k]["supersampled"],observations=e["observations"])
        if changed:
            items[k]["local_geometry"]=describe_local(base,g,changed)
        stats.update(dict(glyphs=1,strokes=len(lines),changed=bool(changed),changed_strokes=len(changed),
                          changed_targets=len(set(changed)&set(focus)),official=k in pages,kai=bool(e["quad"].get("pairs")),
                          outside=outside>0,loop=loops>0,multi=multi>0,ink=max(e["missing"],e["overflow"])>1))
    save(TARGET/"records.json",items)
    save(TARGET/"summary.json",dict(stats,resolutions=conditions,issue_types=kinds))
    print(stats)


def run():
    ap=argparse.ArgumentParser()
    ap.add_argument("--prepare",action="store_true")
    ap.add_argument("--report",action="store_true")
    ap.add_argument("--limit",type=int,default=60)
    args=ap.parse_args()
    rows=dict(ready())
    table=read(ROOT/"data/catalog.json")["characters"]
    if args.prepare:
        prepare_all(rows,table)
    if args.report:
        report(rows,table,args.limit)


if __name__=="__main__":
    run()
