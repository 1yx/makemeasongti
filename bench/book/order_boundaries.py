"""Compare raw GlyphWiki components and a disputed reading to public samples.

PYTHONPATH=. .venv/bin/python bench/book/order_boundaries.py collect
PYTHONPATH=. .venv/bin/python bench/book/order_boundaries.py measure
PYTHONPATH=. .venv/bin/python bench/book/order_boundaries.py publish

The regional probe defines the queue and supplies a disputed reading only.
Its permutation, confidence and failure mode never establish a correct order.
Raw constituent boundaries come from KAGE op 99; the maps are many-to-one
physical observations, retaining unmatched rows and competing positions.
"""
from argparse import ArgumentParser
from collections import Counter
from pathlib import Path
import re

import numpy as np

from bench.book.kage import expand, sample
from order_silhouettes import frame, norm, mm
from order_variants import load_ids, load_table, snapshot
from order_witness import BOOK, external, digest, packet, read, save
from order_witness_sheet import label, graphic, proof

OUT = BOOK/"order11"
KAGE = BOOK/"external/kage"
QUEUE = OUT/"queue.json"
LEDGER = OUT/"records.json"


def progress():
    serial = "".join(read(QUEUE))
    rows = read(LEDGER) if LEDGER.exists() else {}
    if len(serial) != len(set(serial)) or not set(rows) <= set(serial):
        raise ValueError("复核队列与记录不一致")
    info = dict(stage="逐笔复核", task="KAGE 异序的部件边界和笔位核查",
                upstream="外部字形、国标笔序与实楷",
                prior_extra=sum(len(read(BOOK/f"order{i}/records.json")) for i in range(3,11)),
                phase="verify", total=len(serial), released=len(serial), done=len(rows),
                changed=sum(r["changed"] for r in rows.values()),
                status="done" if len(serial)==len(rows) else "working",
                keys="".join(k for k in serial if k not in rows)[:8])
    save(BOOK/"agents/order.json", info)
    print(info, flush=True)


def glyph(name):
    m = re.fullmatch(r"u([0-9a-f]{4,6})(?:[-@].*)?", name)
    if m and int(m[1],16) <= 0x10ffff:
        return chr(int(m[1],16))


def source_spans(store, key, depth=0, at=1):
    """Preserve the actual op numbering, including multiple uses of one part."""
    if depth > 40:
        raise ValueError("递归引用层数异常")
    start = at
    children = []
    value = store[key]
    for line, row in enumerate(value.split("$"),1):
        parts = row.split(":")
        if not parts[0]:
            continue
        op = int(parts[0])
        if op == 99:
            node = source_spans(store,parts[7], depth+1, at)
            node.update(line=line, projection=row)
            at = node["last"]+1
            children.append(node)
        elif op%100 != 0 or parts[1] != "0":
            children.append(dict(line=line, primitive=row, first=at,last=at))
            at += 1
    return dict(key=key, char=glyph(key), first=start, last=at-1, children=children)


def branches(node):
    if "children" in node:
        yield node
        for child in node["children"]:
            yield from branches(child)


def components(node, axes):
    result = []
    for block in branches(node):
        a,b = block["first"], block["last"]
        pts = np.vstack(axes[a-1:b])
        result.append(dict(key=block["key"], char=block["char"], first=a,last=b,
                           box=[mm(i) for i in np.r_[pts.min(0),pts.max(0)]]))
    return result


def collect(keys, controls):
    probe = read(KAGE/"regional-probe.json")
    pending = read(BOOK/"remaining-independent-03.json")
    serial = "".join(k for k,v in probe["labels"].items() if v=="异序" and k in pending)
    if not QUEUE.exists():
        save(QUEUE,[serial[i:i+8] for i in range(0,len(serial),8)])
    if set("".join(read(QUEUE))) != set(serial):
        raise ValueError("冻结队列与可见版本不一致")
    progress()
    keys = keys or serial
    if not set(keys)<=set(serial):
        raise ValueError("字不在复核队列中")
    raw = read(KAGE/"segments.json")
    subset = read(KAGE/"subset.json")
    if raw["archive"] != subset["archive"]:
        raise ValueError("GlyphWiki 版本不一致")
    unpack = expand(subset["source"])
    ids,table = load_ids(),load_table()
    index = read(BOOK/"manifest.json")
    author = read(BOOK/"order-reference.json")["codes"]
    c = read(BOOK/"annex-c.json")["rows"]
    b = read(BOOK/"annex-b.json")["rows"]
    names = read(BOOK/"data/catalog.json")["characters"]
    red = {}
    for fp in (BOOK/"visible-standard").glob("*.json"):
        red.update(read(fp))
    trees = {}
    selected = set(controls)
    if (OUT/"controls.json").exists():
        selected.update(read(OUT/"controls.json"))
    for k in serial:
        prim = raw["rows"][k]
        tree = source_spans(subset["source"],prim["key"])
        source = unpack(prim["key"])
        canonical = [[op,h,t,[[round(x*5.12,2),round(900-y*5.12,2)]
                       for x,y in sample(op,p)]] for op,h,t,p in source]
        if tree["last"]!=len(source) or canonical!=prim["segments"]:
            raise ValueError("绘图原语与冻结行不一致 "+k)
        trees[k] = tree
        selected.update(n["char"] for n in branches(tree) if n["char"] and n["char"]!=k)
        if k in ids:
            selected.update(h for h in ids[k]["text"] if ord(h)>=0x3400 and h!=k)
    refs = external({k:{} for k in sorted(selected | set(serial))})

    def materials(k):
        return dict(gf=table.get(k), red=red.get(k), author=author.get(k),
                    b=b.get(k), c=c.get(k), ids=ids.get(k), examples=refs[k])

    save(OUT/"controls.json", {k:materials(k) for k in sorted(selected)})
    for k in keys:
        file = Path(index[k])
        dest = packet(OUT/"input",k)
        edited = packet(OUT/"glyphs",k)
        if edited.exists() and digest(file)==digest(edited):
            # The submitted version is already the live one. A re-run of the
            # comparison must preserve the original independently observed pair.
            source = read(dest)
            file = Path(source["source"])
            if digest(file)!=source["source_sha256"] or digest(file)==digest(edited):
                raise ValueError("缺少修订前的冻结原稿 "+k)
        doc = read(file)
        asked = probe["rows"][k]
        prim = raw["rows"][k]
        info = materials(k)
        code = (info["gf"] or {}).get("code") or info["author"]
        if not (doc["char"]==k and len(doc["medians"])==len(doc["strokes"])==len(code)):
            raise ValueError("文津原稿与独立字表不一致 "+k)
        if len(asked["axes"])!=len(code) or bool(info["gf"])!=(k in red):
            raise ValueError("对照图不完整 "+k)
        font = BOOK/f"data/font-inputs/{ord(k):x}.json"
        row = dict(char=k, source=str(file),source_sha256=digest(file),document=doc,
                   font_sha256=digest(font),names=names[k], ask=asked, tree=trees[k],
                   components=components(trees[k],[p[3] for p in prim["segments"]]),
                   raw=prim,**info)
        if dest.exists() and digest(file)!=read(dest)["source_sha256"]:
            old = read(dest)
            save(OUT/"history"/(old["source_sha256"]+".json"),old)
        save(dest,row)
    paths = ["external/kage/"+name for name in
             ("regional-probe.json","segments.json","subset.json","IDS.TXT")]
    paths += ["annex-b.json","annex-c.json","order-reference.json","visible-standard.json",
              "remaining-independent-03.json"]
    save(OUT/"sources.json", dict(files={v:digest(BOOK/v) for v in paths},
        archive=raw["archive"], url=raw["url"], controls_sha256=digest(OUT/"controls.json")))
    print("collected",len(keys),"controls",len(selected),"red",len(selected & set(red)),
          "real",sum(bool(refs[k]) for k in selected))


def stations(axes):
    lines = [np.asarray(p,float)*[1,-1] for p in axes]
    box = frame(lines)
    out = []
    for a in lines:
        p = norm(a,box)
        w = np.r_[0,np.linalg.norm(np.diff(p,axis=0),axis=1).cumsum()]
        if w[-1] <= 0:
            raise ValueError("参考轨迹退化")
        t = np.linspace(0,w[-1],21)
        out.append(np.column_stack([np.interp(t,w,r) for r in p.T]))
    return np.stack(out)


def compare(centers, other):
    """Physical observations. No count, class, or order constraint is imposed."""
    f = np.linalg.norm(centers[:,None]-other,axis=-1).mean(2)
    r = np.linalg.norm(centers[:,None]-other[:,::-1],axis=-1).mean(2)
    d = np.minimum(f,r)
    seen = []
    for i,row in enumerate(d):
        j,t = np.argsort(row)[:2]
        seen.append(dict(song=i+1, peer=int(j)+1, forward=mm(f[i,j]),
                         reverse=mm(r[i,j]), next=int(t)+1,gap=mm(row[t]-row[j]),
                         same=mm(row[i]) if i<len(row) else None,
                         mutual=bool(np.argmin(d[:,j])==i)))
    return dict(forward=f.round(3).tolist(), reverse=r.round(3).tolist(), nearest=seen)


def votes(raw, song):
    """Keep the nearest position of each sampled point, including weak votes."""
    counts = []
    for i,points in enumerate(raw,1):
        d = np.linalg.norm(points[:,None,None]-song[None],axis=-1).min(2)
        idx = d.argmin(1)
        counts.append(dict(primitive=i, candidates=[[int(k)+1,int(v)]
            for k,v in Counter(idx.tolist()).most_common()], worst=mm(d.min(1).max())))
    return counts


def measure(keys):
    for k in keys:
        file = packet(OUT/"input",k)
        z = read(file)
        doc = z["document"]
        if digest(Path(z["source"]))!=z["source_sha256"]:
            raise ValueError("上游版本变化 "+k)
        data = snapshot(k,doc)
        song = stations(doc["medians"])
        asked = compare(song,stations(z["ask"]["axes"]))
        prim = stations([a[-1] for a in z["raw"]["segments"]])
        ext = {name:compare(song, stations(ref["medians"])) for name,ref in z["examples"].items()}
        focus = [a["song"] for a in asked["nearest"] if a["song"]!=a["peer"]]
        obs = dict(source_sha256=z["source_sha256"],input_sha256=digest(file),
                   asked=asked,raw=votes(prim,song),examples=ext,focus=focus,**data)
        save(packet(OUT/"evidence",k), obs)
        print(k,''.join(str(n["song"])+"→"+str(n["peer"])+","
                        for n in asked["nearest"] if n["song"]!=n["peer"]))


def sheet(batch,keys):
    svg=[f'<svg xmlns="http://www.w3.org/2000/svg" width="1140" height="{125*len(keys)}">',
         '<rect width="100%" height="100%" fill="white"/>']
    for n,k in enumerate(keys):
        z = read(packet(OUT/"input",k))
        ev = read(packet(OUT/"evidence",k))
        ids = ev["focus"]
        song = z["document"]
        asked = z["ask"]["axes"]
        raw = [r[-1] for r in z["raw"]["segments"]]
        svg += [f'<g transform="translate(0,{125*n})">',
            label(2,13,k+"  原字"),graphic(0,[],ghost=ev["ink"]),
            label(107,13,"文津笔号"),graphic(105,song["medians"],song["strokes"]),
            label(209,13,"文津疑位"),graphic(207,song["medians"],song["strokes"],ids=ids),
            label(311,13,"待查笔位"),graphic(309,asked,ids=ids),
            label(413,13,"外部对照"),graphic(411,asked),
            label(515,13,"原图元"),graphic(513,raw)]
        left=615
        if z["red"]:
            svg += [label(left,13,"GF "+str(z["red"]["page"])),proof(left,z["red"],ids)]
            left+=102
        for name,ref in list(z["examples"].items())[:2]:
            svg += [label(left,13,name),graphic(left,ref["medians"],ref["strokes"])]
            left+=102
        left=max(left,819)
        text = (z["ids"] or {}).get("text","")
        dif = [f'{s["song"]}→{s["peer"]}' for s in ev["asked"]["nearest"] if s["song"]!=s["peer"]]
        b,c = z["b"] or {}, z["c"] or {}
        notes = [text[:30], "作者 "+(z["author"] or ""), "C "+c.get("code",""),
                 "B "+b.get("radical","")+" 部外"+b.get("code","")]
        notes.extend("  ".join(dif[i:i+6]) for i in range(0,len(dif),6))
        svg.extend(label(left+4,14+14*i,t) for i,t in enumerate(notes[:8]))
        svg.append('</g>')
    svg.append('</svg>')
    (OUT/f"batch{batch:02d}.svg").write_text("".join(svg))


def publish(through):
    queue = read(QUEUE)
    notes = read(OUT/"notes.json")
    examples = read(OUT/"controls.json")
    index = read(BOOK/"manifest.json")
    rows = {}
    for batch,keys in enumerate(queue,1):
        for k in keys:
            # An earlier batch may uncover a second member of the same
            # component family. Report only already documented revisions.
            if batch>through and not (k in notes and packet(OUT/"glyphs",k).exists()):
                continue
            note = notes[k]
            origin = packet(OUT/"input",k)
            evidence = packet(OUT/"evidence",k)
            z = read(origin)
            e = read(evidence)
            sha = z["source_sha256"]
            live = digest(Path(index[k]))
            if not (live in {sha, note["draft_sha256"]} and digest(Path(z["source"])) == sha
                    == e["source_sha256"] == note["source_sha256"]
                    and digest(origin)==e["input_sha256"]
                    and digest(evidence)==note["evidence_sha256"]):
                raise ValueError("稿件或对照版本更新，需重查 "+k)
            if not set(note["controls"])<=set(examples):
                raise ValueError("独立样本未采集 "+k+str(set(note["controls"])-set(examples)))
            draft = packet(OUT/"glyphs",k)
            changed = draft.exists()
            if (digest(draft) if changed else sha) != note["draft_sha256"]:
                raise ValueError("修订稿已变 "+k)
            affected = []
            if changed:
                d = read(draft)
                before = z["document"]
                affected = [i for i,(a,b,c,f) in enumerate(zip(d["strokes"],before["strokes"],
                    d["medians"],before["medians"],strict=True),1) if a!=b or c!=f]
                if not affected or d["char"]!=k:
                    raise ValueError("空修订或码位不符 "+k)
                if Counter(zip(d["strokes"], map(str,d["medians"]))) != Counter(
                        zip(before["strokes"], map(str,before["medians"]))):
                    raise ValueError("换序时改变了笔画配对 "+k)
            order = sorted(set(e["focus"]) | set(note["strokes"]))
            details = []
            for i in order:
                nearest = e["asked"]["nearest"][i-1]
                s = z["document"]["medians"][i-1]
                a = z["ask"]["axes"][i-1]
                edited = d["medians"][i-1] if changed else s
                details.append(dict(song=i,song_ends=[s[0],s[-1]],
                                    draft_ends=[edited[0],edited[-1]],
                                    disputed_ends=[a[0],a[-1]],distance=nearest,
                                    red=z["red"]["marks"][i-1] if z["red"] else None))
            rows[k] = dict(**{n:v for n,v in note.items() if n!="strokes"},batch=batch,
                source=z["source"],changed=changed,modified=affected,strokes=order,
                count=len(z["document"]["medians"]),input_sha256=digest(origin),
                disputed=z["ask"]["source"],positions=details,components=z["components"],
                author=z["author"],gf=z["gf"],annex_c=z["c"],annex_b=z["b"],ids=z["ids"],
                paper=(z["red"] or {}).get("page"),actual_samples=list(z["examples"]),
                missing_px2=e["missing_px2"],extra_px2=e["extra_px2"])
    if LEDGER.exists() and not set(read(LEDGER))<=set(rows):
        raise ValueError("不允许回退已发布的观察")
    save(LEDGER,rows)
    summary = dict(documents=len(rows),strokes=sum(r["count"] for r in rows.values()),
        groups=Counter(r["kind"] for r in rows.values()), changed=[k for k,v in rows.items() if v["changed"]],
        variants=[k for k,r in rows.items() if r["uncertainty"]],direct_gf=sum(bool(r["paper"]) for r in rows.values()),
        direct_kai=sum(bool(r["actual_samples"]) for r in rows.values()),
        records_sha256=digest(LEDGER))
    save(OUT/"summary.json",summary)
    print(summary)
    progress()


def main():
    ap=ArgumentParser(description=__doc__)
    ap.add_argument("task",choices=("collect","measure","publish","progress"))
    ap.add_argument("--keys",default="")
    ap.add_argument("--controls",default="")
    ap.add_argument("--through",type=int)
    opt=ap.parse_args()
    if opt.task=="collect":
        collect(opt.keys,opt.controls)
    elif opt.task=="measure":
        queue=read(QUEUE)
        keys=opt.keys or "".join(queue)
        measure(keys)
        for n,batch in enumerate(queue,1):
            if set(batch)&set(keys):
                sheet(n,batch)
    elif opt.task=="publish":
        publish(opt.through or len(read(QUEUE)))
    else:
        progress()


if __name__=="__main__":
    main()
