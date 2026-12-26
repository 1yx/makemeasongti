"""Keep original scans, IDS sources, positional comparisons and review notes.

Rows in order10/readings.json are transcribed reference DATA. They are not
used to construct or approve strokes. The same scripts can be run on a
different review queue. Run order_print.py before collecting this evidence.
"""
from argparse import ArgumentParser
from collections import Counter, defaultdict
from pathlib import Path

import cv2
from shapely.geometry import LineString
from shapely.ops import unary_union

from engine.outlines import parse, shape
from order_axis import observations
from order_print import ROOT, QUEUE, READING, capture
from order_silhouettes import polygon_masks, red_masks, axes_masks, mm
from order_witness import BOOK, digest, read, save, packet, external
from order_witness_sheet import graphic, proof, label


TABLE = Path("../../vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv")
IDS = BOOK/"external/kage/IDS.TXT"
LEDGER = ROOT/"records.json"
SCALE = 100/1024


def progress(status="working",keys=""):
    serial = "".join(read(QUEUE))
    rows = read(LEDGER) if LEDGER.exists() else {}
    if not set(rows)<=set(serial) or status=="done" and set(rows)!=set(serial):
        raise ValueError("当前记录与队列不匹配")
    info = dict(stage="逐笔复核",task="附录C印刷笔序与变体核查",
                upstream="附录C扫描原页、作者笔序与实样",
                prior_extra=sum(len(read(BOOK/f"order{i}/records.json")) for i in range(3,10)),
                phase="verify",total=len(serial),released=len(serial),done=len(rows),
                changed=sum(r["changed"] for r in rows.values()),status=status,
                keys=keys[:8] or "".join(k for k in serial if k not in rows)[:8])
    save(BOOK/"agents/order.json",info)
    print(info,flush=True)


def load_ids():
    result = {}
    for i,line in enumerate(IDS.read_text(encoding="utf-8-sig").splitlines(),1):
        fields = line.split("\t")
        if line.startswith("U+") and len(fields)>=3:
            result[fields[1]] = dict(line=i,text=line)
    return result


def load_table():
    result = {}
    for i,line in enumerate(TABLE.read_text(encoding="utf-8-sig").splitlines()[1:],2):
        fields = line.split("\t")
        if len(fields)<7:
            continue
        result[fields[3]]=dict(line=i,serial=fields[2],code=fields[6])
    return result


def snapshot(k,doc):
    shape_paths = doc["strokes"]
    axes = doc["medians"]
    native = read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
    raw = shape(parse(native))
    pens = [shape(parse(s)) for s in shape_paths]
    merged = unary_union(pens)
    song = observations(*polygon_masks(shape_paths,native), axes)
    for p,line,pen in zip(song["strokes"],axes,pens,strict=True):
        path = LineString(line)
        p["outside_stroke_px"] = mm(path.difference(pen).length*SCALE)
        p["outside_native_px"] = mm(path.difference(raw).length*SCALE)
    return dict(ink=native,song=song,missing_px2=mm(raw.difference(merged).area*SCALE*SCALE),
                extra_px2=mm(merged.difference(raw).area*SCALE*SCALE))


def separate(target, other):
    if len(target)!=len(other):
        raise ValueError("无法按相同序号比较")
    return [i for i,(a,b) in enumerate(zip(target,other),1) if a!=b]


def capture_controls(selected, refs, ids, table, author, primitive, annex):
    scanned = read(READING/"codes-full.json")
    rows = {}
    per_column = defaultdict(int)
    for r in scanned:
        slot = r["page"],r["side"]
        per_column[slot]+=1
        m = r.get("match") or {}
        k = m.get("dual")
        if k not in selected or not m.get("confident"):
            continue
        if not (int(m["u"],16)==ord(k) and m["g"]==k.encode("gb18030").hex().upper()):
            raise ValueError("标识错误 "+k)
        c = capture(k,"C",r["page"],r["side"]+1,r["y"])
        c.update(serial=r["serial"], row=per_column[slot], transcript=r["code"],
                 gb=m["g"],unicode=m["u"])
        rows[k]=c
    red = {}
    for page in (BOOK/"visible-standard").glob("*.json"):
        red.update({k:v for k,v in read(page).items() if k in selected})
    controls = {}
    for k in selected:
        src = dict(gf=table.get(k),red=red.get(k),ids=ids.get(k),
                   author=author.get(k),annex=rows.get(k),examples=refs[k],kage=primitive.get(k))
        if k in red:
            src["red_geometry"] = observations(*red_masks(red[k]))
        controls[k]=src
    save(ROOT/"controls.json", controls)


def collect(keys, controls, report_progress=True):
    all_keys = "".join(read(QUEUE))
    if not keys:
        keys = all_keys
    if not controls:
        controls = "".join(read(ROOT/"controls.json"))
    index = read(BOOK/"manifest.json")
    readings = read(ROOT/"readings.json")
    scans = read(ROOT/"scans.json")
    ids, table = load_ids(), load_table()
    refs = external({k:{} for k in keys+controls})
    author = read(BOOK/"order-reference.json")
    ann = read(BOOK/"annex-c.json")
    kage = read(BOOK/"external/kage/segments.json")
    names = read(BOOK/"data/catalog.json")["characters"]
    if ann["recognition_sha256"] != digest(READING/"codes-full.json"):
        raise ValueError("附录C双码索引已更新")
    capture_controls(controls, refs, ids, table, author["codes"], kage["rows"], ann)
    for k in keys:
        p = Path(index[k])
        doc = read(p)
        a = author["codes"][k]
        b = readings[k]
        c = scans[k]["C"]["transcript"]
        if doc["char"]!=k or not len(doc["medians"])==len(a)==len(c):
            raise ValueError("稿件或参考笔数已变化 "+k)
        for section in ("B","C"):
            scan = scans[k][section]
            recorded = b[section.lower()+"_image_sha256"]
            if digest(Path(scan["image"]))!=recorded or recorded!=scan["image_sha256"]:
                raise ValueError("表格原页更新 "+k)
        code_diff = separate(a,c)
        compared = []
        if b["start_ordinal"]:
            for i, value in enumerate(b["b_code"], b["start_ordinal"]):
                compared.append(dict(stroke=i, author=a[i-1], printed_C=c[i-1], printed_B=value))
        data = dict(char=k,source=index[k],source_sha256=digest(p),document=doc,
                    names=[r[0] for r in names[k]["sequence"]],author=a,annex=c,
                    scans=scans[k],reading=b,code_diff=code_diff,comparable=compared,
                    ids=ids.get(k),examples=refs[k],kage=kage["rows"].get(k))
        ev = snapshot(k,doc)
        data["ink"] = ev.pop("ink")
        if data["kage"]:
            parts = [t[3] for t in data["kage"]["segments"]]
            ev["primitives"] = observations(*axes_masks(parts),parts)
        ev["examples"] = {n:observations(*polygon_masks(v["strokes"]),v["medians"])
                          for n,v in data["examples"].items()}
        target = packet(ROOT/"input",k)
        if target.exists() and read(target)!=data:
            save(ROOT/"history"/(digest(target)+".json"), read(target))
        save(target,data)
        ev["input_sha256"]=digest(target)
        save(packet(ROOT/"evidence",k),ev)
    provenance = dict(pdf=read(ROOT/"pdf.json"), ids=dict(path=str(IDS),sha256=digest(IDS)),
                      gf=dict(path=str(TABLE),sha256=digest(TABLE)),
                      controls_sha256=digest(ROOT/"controls.json"),
                      annex_sha256=digest(READING/"codes-full.json"),
                      author=dict(url=author["url"],blob=author["blob"]),kage=kage["url"])
    save(ROOT/"sources.json", provenance)
    print("observed",len(keys),"controls",len(controls))
    if report_progress:
        progress()


def raw_card(d, width, focus):
    g = d["document"]
    ids = d["code_diff"] if focus else []
    card = [label(1,12,d["char"]+"  原墨"), graphic(0,[],ghost=d["ink"]),
            label(104,12,"当前稿"),graphic(104,g["medians"],g["strokes"]),
            label(208,12,"疑笔 "+",".join(map(str,ids))),graphic(208,g["medians"],g["strokes"],ids)]
    if d["kage"]:
        lines = [p[3] for p in d["kage"]["segments"]]
        card += [label(312,12,d["kage"]["key"]),graphic(312,lines)]
    for j,(name,ex) in enumerate(d["examples"].items(),4):
        x=104*j
        card += [label(x,12,name),graphic(x,ex["medians"],ex["strokes"],ids)]
    for i,text in enumerate(("文津 "+d["author"],"附录C "+d["annex"],
                             "部外 "+d["reading"]["b_code"],d["ids"]["text"])):
        card.append(label(104*(width-3),35+i*20,text,10))
    return "".join(card)


def render(folder,name,items,width):
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{len(items)*121}">',
           '<rect width="100%" height="100%" fill="white"/>']
    for j,entry in enumerate(items):
        svg.extend([f'<g transform="translate(0 {j*121})">',entry,"</g>"])
    svg.append("</svg>")
    folder.mkdir(exist_ok=True)
    (folder/(name+".svg")).write_text("".join(svg))


def sheet():
    controls = read(ROOT/"controls.json")
    for n,batch in enumerate(read(QUEUE),1):
        folder = ROOT/f"batch{n:02d}"
        for focus in (False,True):
            cards = [raw_card(read(packet(ROOT/"input",k)),12,focus) for k in batch]
            render(folder,"focus" if focus else "compare",cards,1248)
    pool = []
    for k,src in controls.items():
        elems = [label(1,12,k+"  "+(src["author"] or ""))]
        if src["red"]:
            elems += [proof(0,src["red"],()), label(0,119,"GF "+str(src["red"]["page"]))]
        if src["annex"]:
            row = src["annex"]
            elems.append(label(650,18,f'附录C {row["pdf_page"]} 页第 {row["serial"]} 行'))
            elems.append(label(650,39,row["transcript"]))
        for i,(key,ref) in enumerate(src["examples"].items(),1):
            elems += [label(i*105,12,key),graphic(i*105,ref["medians"],ref["strokes"])]
        pool.append("".join(elems))
    for j in range(0,len(pool),8):
        render(ROOT,f"controls{j//8+1:02d}",pool[j:j+8],841)


def publish(through, report_progress=True):
    group=read(QUEUE)
    selected="".join(group[:through])
    notes=read(ROOT/"notes.json")
    manifest=read(BOOK/"manifest.json")
    examples=read(ROOT/"controls.json")
    if LEDGER.is_file() and set(read(LEDGER))-set(selected):
        raise ValueError("不能回退已观察字数")
    rows={}
    for k in selected:
        source=Path(manifest[k])
        data=packet(ROOT/"input",k)
        phys=packet(ROOT/"evidence",k)
        inp,ev,note=read(data),read(phys),notes[k]
        if not (note["source_sha256"]==inp["source_sha256"]==digest(source)
                and manifest[k]==inp["source"] and ev["input_sha256"]==digest(data)):
            raise ValueError("稿件已有更新 "+k)
        if note["evidence_sha256"]!=digest(phys):
            raise ValueError("关联实样已更新 "+k)
        draft=packet(ROOT/"glyphs",k)
        changed=draft.exists()
        changed_strokes=set()
        if changed:
            proposal=read(draft)
            if note["draft_sha256"]!=digest(draft) or proposal["char"]!=k:
                raise ValueError("新稿不一致 "+k)
            for name in ("strokes","medians"):
                changed_strokes.update(i for i,(a,b) in enumerate(
                    zip(inp["document"][name],proposal[name],strict=True),1) if a!=b)
            if not changed_strokes:
                raise ValueError("无实际修订 "+k)
        elif note["draft_sha256"]!=digest(source):
            raise ValueError("缺少新稿 "+k)
        cited={}
        for key in note["controls"]:
            example=examples[key]
            red=example.get("red")
            cited[key]=dict(annex=example["annex"],gf=example["gf"],author=example["author"],
                            gf_page=red["page"] if red else None,
                            references=list(example["examples"]))
        pens={}
        if not set(inp["code_diff"])<=set(note["strokes"]):
            raise ValueError("缺少差异笔号 "+k)
        for i in note["strokes"]:
            pen=ev["song"]["strokes"][i-1]
            pens[i]=dict(name=inp["names"][i-1],native=pen["native"],bbox=pen["bbox"],
                         center=pen["center"],outside_stroke_px=pen["outside_stroke_px"])
        rows[k]=dict(**note,source=str(source),changed=changed,
                     changed_strokes=sorted(changed_strokes),
                     status="修订候选" if changed else "保留对照",
                     input=str(data),input_sha256=digest(data),evidence=str(phys),
                     ids=inp["ids"],author=inp["author"],annex=inp["annex"],
                     code_diff=inp["code_diff"],printouts=inp["scans"],reading=inp["reading"],
                     comparable=inp["comparable"],observations=pens,
                     count=len(inp["names"]),examples=cited,
                     missing_px2=ev["missing_px2"],extra_px2=ev["extra_px2"])
    save(LEDGER,rows)
    summary=dict(documents=len(rows),strokes=sum(r["count"]for r in rows.values()),
                 revised=sum(r["changed"]for r in rows.values()),
                 divergent=sum(bool(r["code_diff"]) for r in rows.values()),
                 differences=sum(len(r["code_diff"]) for r in rows.values()),
                 groups=Counter(r["kind"] for r in rows.values()),
                 uncertain=[k for k,r in rows.items() if r["uncertainty"]],
                 records_sha256=digest(LEDGER))
    save(ROOT/"summary.json",summary)
    print(summary,flush=True)
    if report_progress:
        progress("done" if through==len(group) else "working")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("task",choices=("collect","sheet","progress","publish"))
    parser.add_argument("--keys",default="")
    parser.add_argument("--controls",default="")
    parser.add_argument("--through",type=int)
    parser.add_argument("--no-progress",action="store_true")
    args = parser.parse_args()
    if args.task=="collect":
        collect(args.keys,args.controls,not args.no_progress)
    elif args.task=="sheet":
        sheet()
    elif args.task=="publish":
        publish(args.through or len(read(QUEUE)),not args.no_progress)
    else:
        progress(keys=args.keys)
