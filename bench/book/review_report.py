"""Attach reproducible observations to candidates. This module signs off no glyph."""
import json
from pathlib import Path
from collections import Counter

from bench.book.review_evidence import ROOT, OUT, subset, saved, sha, read


def describe(check, median, name):
    first = ",".join(str(round(x)) for x in median[0])
    last = ",".join(str(round(x)) for x in median[-1])
    n = check["stroke"]
    note = f"第{n}笔{name}从({first})至({last})"
    if check["contacts"]:
        j,seam,area = max(check["contacts"],key=lambda item:item[1]+item[2]**.5)
        if area>0:
            note+=f"，与第{j}笔重叠{area}平方单位"
        else:
            note+=f"，与第{j}笔共边长{seam}"
    else:
        note+=f"，与邻笔无共边或重叠"
    return note + "。"


def report():
    rows = subset()
    edits = read(Path(__file__).with_name("review_edits.json"))
    notes = read(Path(__file__).with_name("review_observations.json"))
    standard = read(Path(__file__).with_name("review_standard_observations.json"))
    pages = read(OUT/"official/pages.json")
    axis = ROOT/"review3/prior.json"
    previous = read(axis) if axis.is_file() else {}
    canvas = read(OUT/"canvas.json")
    catalog = read(ROOT/"data/catalog.json")["characters"]
    records = {}
    changes = Counter()
    for k,v in rows.items():
        src=saved(k,rows)
        qa=read(src.parent.parent/f"detail/{k}-qa.json")
        original=read(src)
        candidate=OUT/f"glyphs/{k}.json"
        g=read(candidate)
        base=read(OUT/f"baseline/{k}.json")
        parsed=read(OUT/f"evidence/{k}.json")
        ref=read(OUT/f"reference/{k}.json")
        glyph_hash=sha(candidate.read_bytes())
        ink_hash=sha((ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes())
        if (any(t["glyph_sha256"]!=glyph_hash or t["ink_sha256"]!=ink_hash
                for t in [parsed,canvas[k],ref])
            or base["glyph_sha256"]!=sha(src.read_bytes()) or base["ink_sha256"]!=ink_hash):
            raise ValueError(f"证据与稿件不一致 {k}")
        count=len(g["strokes"])
        paths=[i+1 for i in range(count) if original["strokes"][i]!=g["strokes"][i]]
        lines=[i+1 for i in range(count) if original["medians"][i]!=g["medians"][i]]
        touched=sorted(set(paths+lines))
        if bool(touched)!=(k in edits):
            raise ValueError(f"修订记录不一致 {k}")
        # The previous queue only identifies which strokes to show.
        suspects=set(qa["verdict"]["suspect_strokes"]+qa["metrics"]["fragmented_strokes"])
        suspects.update(touched)
        if k in pages:
            suspects.update(pages[k]["strokes"])
        if k in previous:
            suspects.update(previous[k]["strokes"])
        suspects.update(j["stroke"] for j in ref["quad"]["pairs"] if j.get("cos",1)<.5)
        suspects.update(t["stroke"] for t in base["checks"] if t["outside"] or t["self_cross"])
        ids=sorted(suspects)
        selected=ids or list(range(1,count+1))
        desc=[describe(parsed["checks"][i-1],g["medians"][i-1],catalog[k]["sequence"][i-1][0]) for i in selected]
        basis=[]
        if k in edits:
            basis.append(edits[k]["reason"])
        if k in notes:
            basis.append(notes[k])
        if k in standard:
            page=pages[k]
            if base["glyph_sha256"]!=glyph_hash or page["code"]!=ref["standard"]:
                raise ValueError(f"逐格对照稿已变化 {k}")
            basis.append(f"核对 GF 0023—2020 第{page['page']}页第{page['row']}号。"+standard[k])
        if k in previous:
            if previous[k]["glyph_sha256"]!=glyph_hash:
                raise ValueError(k+" 中线复核需要更新")
            basis.append(previous[k]["basis"])
        basis.extend(desc)
        basis.append(f"与文津原字相比，笔画并集缺墨{parsed['missing']}、多墨{parsed['overflow']}平方单位。")
        cross=ref["quad"]
        pair=cross["pairs"]
        same=sum(p["ref"]==p["stroke"] for p in pair)
        outside=round(sum(t["outside"] for t in parsed["checks"]),3)
        loops=[t["stroke"] for t in parsed["checks"] if t["self_cross"]]
        basis.append(f"全字中线越界长度{outside}，自交{len(loops)}笔。")
        origin="规范表" if ref["standard"] else "补充笔顺表"
        order=ref["standard"] or ref["alternative"]
        basis.append(f"{origin}为{order}，楷体同号配对{same}/{count}。")
        if parsed["archive"]:
            overlap=min(t["archive_iou"] for t in parsed["checks"])
            basis.append(f"旧确认稿逐笔交并比最低{overlap}。")
        warn=list(ref["observations"])
        if order!=ref["catalog"] or len(order)!=count:
            warn.append({"axis":"order","detail":"基础表与本字笔序目录需要核对"})
        record=dict(strokes=ids,changed=bool(touched),basis="".join(basis),
                    changed_paths=paths,changed_medians=lines,
                    source_sha256=base["glyph_sha256"],glyph_sha256=glyph_hash,
                    font_issue=ref["notches"] or None,
                    font_check=dict(original_sha256=ink_hash,method="直线笔缘内凹且至少一侧斜边与原字一致"),
                    archive=parsed["archive"],canvas=canvas[k]["supersampled"],
                    observations=warn,source_state=v["state"],
                    evidence=[f"evidence/{k}.json",f"reference/{k}.json","canvas.json"])
        records[k]=record
        if k in standard:
            record["evidence"].append("official/"+pages[k]["image"])
        if k in previous:
            record["evidence"].append(f"../review3/evidence/{k}.json")
        changes.update(dict(glyphs=1,strokes=count,changed=bool(touched),paths=len(paths),
                            medians=len(lines),changed_strokes=len(touched),archive=bool(parsed["archive"]),
                            reference_notes=bool(warn),source_notch=bool(ref["notches"])))
    target=OUT/"records.json"
    tmp=target.with_suffix(".tmp")
    tmp.write_text(json.dumps(records,ensure_ascii=False,indent=1)+"\n")
    tmp.replace(target)
    print(changes)


if __name__=="__main__":
    report()
