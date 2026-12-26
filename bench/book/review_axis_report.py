"""Record measured motion, endpoint support and contacts, without acceptance labels."""
from collections import Counter
from pathlib import Path
import json

from bench.book.review_axis import TARGET
from bench.book.review_evidence import ROOT, OUT, sha, read


def motion(t,g):
    i=t["stroke"]
    name=t["name"]
    m=g["medians"][i-1]
    least=min(m,key=lambda v:v[1])
    sentence=f"第{i}笔{name}从{tuple(map(round,m[0]))}至{tuple(map(round,m[-1]))}。"
    if name=="提":
        if t["back_y"]>180:
            sentence+=f"从左侧引笔进入圆头，最低点{tuple(map(round,least))}，随后向右上提。"
        else:
            sentence+=f"净向右{t['dx']}、向上{t['dy']}单位。"
    elif name=="竖钩":
        sentence+=f"先下行至{tuple(map(round,least))}，钩段向左收。"
    elif name=="竖":
        sentence+=f"纵向下行{-t['dy']}单位。"
    a,b=t["clearance"][0],t["clearance"][-1]
    sentence+=f"两端距本笔轮廓{a[0]}和{b[0]}单位，距原字边界{a[1]}和{b[1]}单位。"
    if not t["contacts"]:
        sentence+="两侧无与邻笔共享的切口或重叠区。"
    else:
        for j,s,u in t["contacts"]:
            sentence+=f"与第{j}笔共边长{s}，重叠面积{u}。"
    return sentence


def main():
    q=read(TARGET/"queue.json")
    canvas=read(TARGET/"canvas.json")
    styles=read(TARGET/"alternatives/styles.json")
    edits=read(Path(__file__).with_name("review_axis_edits.json"))
    std=read(TARGET/"official/pages.json")
    refs=read(ROOT/"input.json")
    fallback=read(ROOT/"order-reference.json")["codes"]
    catalog=read(ROOT/"data/catalog.json")["characters"]
    records={}
    previous={}
    counts=Counter()
    for k in q["order"]:
        e=read(TARGET/f"evidence/{k}.json")
        initial=k in q["prior"]
        path=(OUT if initial else TARGET)/f"glyphs/{k}.json"
        g=read(path)
        glyph_hash=sha(path.read_bytes())
        native_hash=sha((ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes())
        if e["glyph_sha256"]!=glyph_hash or e["ink_sha256"]!=native_hash:
            raise ValueError(k+" 证据摘要不符")
        ids={s["stroke"] for s in e["profile"]}
        evidence=[f"evidence/{k}.json","canvas.json"]
        parts=[motion(t,g) for t in e["profile"]]
        if initial:
            previous[k]=dict(glyph_sha256=glyph_hash,strokes=sorted(ids),basis="".join(parts))
            continue
        if canvas[k]["glyph_sha256"]!=glyph_hash or canvas[k]["ink_sha256"]!=native_hash:
            raise ValueError(k+" 浏览器复核摘要不符")
        if k in edits:
            parts.insert(0,edits[k]["reason"])
            ids.update(map(int,edits[k]["changes"]))
        if k in styles:
            parts.append(styles[k]["basis"]+"保留原稿，直接提的版本独立存档。")
            evidence.append(f"alternatives/{k}.json")
        if e["archive"]:
            parts.append(f"与可核对的历史稿逐笔交并比最低{min(x['archive_iou'] for x in e['checks'])}。")
        code=refs[k]["official"] if refs[k].get("official") else fallback[k]
        notes=e["observations"]
        if code!=catalog[k]["code"] or len(code)!=len(g["strokes"]):
            notes.append(dict(axis="order",detail="笔类码不同"))
        if k in std:
            page=std[k]
            if page["code"]!=code:
                raise ValueError(k+" 规范图编码不符")
            parts.append(f"GF 0023—2020 第{page['page']}页第{page['row']}号逐格核对，笔顺码{code}，缺少楷体中线。")
            evidence.append("official/"+page["image"])
        else:
            count=sum(t["stroke"]==t["ref"] for t in e["quad"]["pairs"])
            parts.append(f"笔顺码{code}，楷体同号对照{count}/{len(g['strokes'])}。")
        outside=round(sum(t["outside"] for t in e["checks"]),3)
        crossed=sum(t["self_cross"] for t in e["checks"])
        parts.append(f"全字原墨缺失{e['missing']}、多墨{e['overflow']}平方单位，中线出界长{outside}，自交{crossed}笔。")
        records[k]=dict(strokes=sorted(ids),changed=k in edits,basis="".join(parts),evidence=evidence,
                        source_sha256=q["rows"][k]["sha256"],glyph_sha256=glyph_hash,
                        font_issue=e["notches"] or None,font_check=dict(original_sha256=native_hash,
                        method="直线笔缘内凹且至少一侧斜边与原字一致"),observations=notes,
                        archive=e["archive"],canvas=canvas[k]["supersampled"])
        counts.update(dict(glyphs=1,strokes=len(g["strokes"]),changed=k in edits,variants=k in styles,
                           archive=bool(e["archive"]),no_kai=k in std,outside=outside>0,loop=crossed>0,
                           multi=any(t["comp"]>1 or t["holes"] for t in e["checks"]),
                           ink=max(e["missing"],e["overflow"])>1,notches=bool(e["notches"])))
    for filename,data in (("records.json",records),("prior.json",previous)):
        tmp=TARGET/(filename+".tmp")
        tmp.write_text(json.dumps(data,ensure_ascii=False,indent=1)+"\n")
        tmp.replace(TARGET/filename)
    print(counts)


if __name__=="__main__":
    main()
