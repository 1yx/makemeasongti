"""Audit the provenance of the boundary review and draw its cited examples.

This checks file consistency and illustrates the observations. It never
decides whether the original or the replacement is correct.
"""
from base64 import b64encode
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path

import cv2
import numpy as np

from order_boundaries import OUT, LEDGER, QUEUE
from order_silhouettes import red_masks
from order_variants import load_table, load_ids
from order_witness import BOOK, digest, read, save, packet
from order_witness_sheet import label


def original_rows(rows):
    """Verify the cited public examples on their exact lines."""
    table = load_table()
    ids = load_ids()
    wanted = defaultdict(dict)
    for k,r in rows.items():
        if r["gf"]!=table.get(k) or r["ids"]!=ids.get(k):
            raise ValueError("结构或笔顺表更新 "+k)
        for example in r["examples"].values():
            wanted[example["path"]][example["line"]]=(k,example["sha256"])
    for path,expected in wanted.items():
        with Path(path).open("rb") as f:
            for line,text in enumerate(f,1):
                if line in expected:
                    key,sha=expected.pop(line)
                    if sha256(text.strip()).hexdigest()!=sha:
                        raise ValueError("实样行号或内容变化 "+key)
        if expected:
            raise ValueError("实样行缺失 "+path)
    for p in (BOOK/"visible-standard").glob("*.json"):
        for k,item in read(p).items():
            if k in rows and item!=rows[k]["red"]:
                raise ValueError("规范逐笔图变化 "+k)


def origin_report():
    provenance = read(OUT/"sources.json")
    for name,sha in provenance["files"].items():
        if digest(BOOK/name)!=sha:
            raise ValueError("来源更新 "+name)
    if provenance["controls_sha256"]!=digest(OUT/"controls.json"):
        raise ValueError("实样集合更新")
    records = read(LEDGER)
    control = read(OUT/"controls.json")
    files = read(BOOK/"manifest.json")
    if set(records)!=set("".join(read(QUEUE))) or digest(LEDGER)!=read(OUT/"summary.json")["records_sha256"]:
        raise ValueError("记录或队列不齐")
    docs = {}
    for k,r in records.items():
        file = packet(OUT/"input",k)
        evidence = packet(OUT/"evidence",k)
        if digest(file)!=r["input_sha256"] or digest(evidence)!=r["evidence_sha256"]:
            raise ValueError("笔位记录变化 "+k)
        z = read(file)
        docs[k]=z
        e = read(evidence)
        if e["input_sha256"]!=r["input_sha256"] or e["source_sha256"]!=r["source_sha256"]:
            raise ValueError("笔位与原稿版本不符 "+k)
        if digest(Path(r["source"]))!=r["source_sha256"] or z["document"]!=read(r["source"]):
            raise ValueError("源文件与留存稿不符 "+k)
        if digest(BOOK/f"data/font-inputs/{ord(k):x}.json")!=z["font_sha256"]:
            raise ValueError("字库轮廓已变 "+k)
        live = digest(Path(files[k]))
        if live not in {r["draft_sha256"],r["source_sha256"]}:
            raise ValueError("实际引用版本已变 "+k)
        if not all(1<=i<=r["count"] for i in r["strokes"]):
            raise ValueError("疑笔超界 "+k)
        for c in r["controls"]:
            if c not in control:
                raise ValueError("对照样本未存档 "+c)
        if r["changed"]:
            p = packet(OUT/"glyphs",k)
            if digest(p)!=r["draft_sha256"]:
                raise ValueError("落盘稿已变 "+k)
            def parts(a):
                return Counter((s,tuple(map(tuple,m))) for s,m in zip(
                    a["strokes"],a["medians"],strict=True))
            if parts(z["document"])!=parts(read(p)):
                raise ValueError("原始笔画和中线没有成对保留 "+k)
    original_rows({**control,**docs})
    return records,control,docs


def outline(x,doc,idx):
    pieces = [f'<g transform="translate({x},105) scale(.09765625,-.09765625)">']
    for s in doc["strokes"]:
        pieces.append(f'<path d="{s}" fill="#d6dce0"/>')
    s=doc["strokes"][idx-1]
    line=doc["medians"][idx-1]
    points=" ".join(f"{a},{b}" for a,b in line)
    pieces.append(f'<path d="{s}" fill="#ad2647"/>')
    pieces.append(f'<polyline points="{points}" fill="none" stroke="#521022" stroke-width="8"/>')
    a,b=line[0]
    pieces.append(f'<circle cx="{a}" cy="{b}" r="13" fill="white" stroke="#521022" stroke-width="6"/>')
    pieces.append('</g>')
    return "".join(pieces)


def red(x,item,n):
    masks,_=red_masks(item)
    img=np.full((masks.shape[1],masks.shape[2],3),255,np.uint8)
    img[masks.any(0)]=[224,220,214]
    img[masks[n-1]>0]=[71,38,173]
    enc=b64encode(cv2.imencode(".png",img)[1]).decode("ascii")
    return f'<image x="{x}" y="17" width="100" height="100" href="data:image/png;base64,{enc}"/>'


def make_sheet(records,controls,docs):
    anchors=read(OUT/"cited-positions.json")
    if set(anchors)!={k for k,r in records.items() if r["changed"]}:
        raise ValueError("补充资料与修订清单不符")
    panels=[]
    locations={}
    top=50
    for k,item in anchors.items():
        r=records[k]
        before=docs[k]["document"]
        after=read(packet(OUT/"glyphs",k))
        loc=[]
        for j,n in enumerate(item["target"]):
            cells=[f'<g transform="translate(10,{top})">']
            cells.append(label(0,14,k+"   第"+str(n)+"笔",15))
            entries=[]
            for x,title,doc in [(105,"原稿",before),(225,"换序后",after)]:
                cells.extend([label(x,14,title),outline(x,doc,n)])
                line=doc["medians"][n-1]
                entries.append(dict(source=title,stroke=n,ends=[line[0],line[-1]]))
            for i,obs in enumerate(item["samples"]):
                h=obs["character"]
                sample=controls[h]
                pos=obs["positions"][j]
                start=345+140*i
                if obs["type"]=="GF":
                    data=sample["red"]
                    cells += [label(start,14,f"{h} GF 第{data['page']}页  第{pos}笔"),
                              red(start,data,pos)]
                    entries.append(dict(source="GF",char=h,stroke=pos,page=data["page"],
                        origin=data["origins"][pos-1],mark=data["marks"][pos-1]))
                else:
                    ex=sample["examples"][obs["type"]]
                    cells += [label(start,14,f"{h} {obs['type']}  第{pos}笔"),outline(start,ex,pos)]
                    pen=ex["medians"][pos-1]
                    entries.append(dict(source=obs["type"],char=h,stroke=pos,line=ex["line"],
                        ends=[pen[0],pen[-1]]))
            cells.append("</g>")
            panels.extend(cells)
            top+=122
            loc.append(entries)
        locations[k]=dict(source_sha256=r["source_sha256"], draft_sha256=r["draft_sha256"], positions=loc)
        top+=12
    width=365+140*max(len(v["samples"]) for v in anchors.values())
    body=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{top}">',
          '<rect width="100%" height="100%" fill="white"/>',
          label(12,25,"同一行比较笔位。红色为该笔，空心圆为中线起点。GF 按原表红墨逐笔显示。",14)]
    (OUT/"changes.svg").write_text("".join(body+panels+["</svg>"]))
    save(OUT/"changes.json",locations)


if __name__=="__main__":
    records,controls,docs=origin_report()
    make_sheet(records,controls,docs)
    print(len(records),"documents",sum(r["count"] for r in records.values()),"strokes",
          len(controls),"controls",sum(r["changed"] for r in records.values()),"revisions")
