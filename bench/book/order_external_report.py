"""Attach independent observations for trace-poor characters to the review ledger."""
from collections import Counter
from order_roll import BOOK, ROOT, read, save, digest


def evidence(k,record,ev,src,proof,annex,codes,references,edited,g):
    from order_elements import archive, compare
    if proof["source_sha256"]!=record["source_sha256"]:
        raise ValueError("外部片段的源版本已变化 "+k)
    if edited:
        raw,_=archive()
        current=compare(k,g,ev,read(src/"heiti.json")[k],raw[k])
        current["source_sha256"]=record["draft_sha256"]
        save(ROOT/"recheck"/(k+".json"),current)
        record["candidate_measurements"]=str(ROOT/"recheck"/(k+".json"))
    else:
        current=proof
    row=annex[k]
    code=codes[k]
    adjacent=current["adjacent"]
    pairs={tuple(a["strokes"]) for a in references if not a["opposite"]}
    cover=[a["strokes"] for a in adjacent if tuple(a["strokes"]) in pairs]
    no_cover=[a["strokes"] for a in adjacent if tuple(a["strokes"]) not in pairs]
    image=current["heiti"]
    order_warning=[a["strokes"] for a in adjacent if a["descending"] or a["revisit"]]
    watch=set(current["reverse"]+current["weak"])
    watch.update(i for pair in order_warning for i in pair)
    watch.update(i for pair in record["component_opposite"] for i in pair)
    conflicts=[i+1 for i,(a,b) in enumerate(zip(code,row["code"])) if a!=b]
    counts=Counter(s["name"]for s in ev["strokes"])
    relation=list(dict.fromkeys(i for pair in no_cover for i in pair))[:2]
    note=f"附录 C 第{row['page']}页第{row['column']}栏{row['serial']}项为{row['code']}。"
    if conflicts:
        note+="与作者码不同的笔号为"+"、".join(map(str,conflicts))+"。"
    note+=f"GlyphWiki {current['glyph']} 原始绘制片段共{current['count']}条。"
    if relation:
        a,b=[ev["strokes"][i-1] for i in relation]
        v=next(x for x in adjacent if x['strokes']==relation)
        x,y=v["offset"]
        note+=f"第{b['stroke']}笔{b['name']}相对第{a['stroke']}笔{a['name']}的轮廓中心向右、向上偏移分别为{x:+g}、{y:+g}单位。"
        if all(v["raw"]):
            note+="位置接近的外部片段编号分别为"+"、".join(map(str,v["raw"]))+"。"
    if image:
        note+=f"黑体轮廓距离最大处在第{image['max_stroke']}笔，约{image['max_distance']:.1f}像素。"
    if current["reverse"]:
        note+="局部外部线段朝向差异见第"+"、".join(map(str,current["reverse"]))+"笔。"
    note+="无同字规范逐笔图。黑体提供笔位，绘制片段可能分笔或合笔，未据片段序号判定书写先后。"
    if no_cover:
        note+=f"另有{len(no_cover)}对相邻同码笔缺直接的规范部件笔位对照。"
    scarcity=[]
    if len(current["weak"])>=max(2,.2*len(code)):scarcity.append("局部轨迹缺少稳定对应")
    if len(cover)==0 and no_cover:scarcity.append("相邻同码笔缺规范局部对照")
    if not image:scarcity.append("黑体缺字")
    if not references:scarcity.append("缺同部件规范样本")
    if conflicts:scarcity.append("作者与附录异码")
    if ev["catalog_code"]!=code:scarcity.append("部件目录异码")
    record.update(kind="表外字笔顺与方向",author=code,gb25741=row,code_conflicts=conflicts,
                  comparison=str(src/"compare.png"),external_measurements=str(src/"elements.json"),
                  witness_archive=str(ROOT/"archive.json"),glyphwiki_key=current["glyph"],
                  glyphwiki_primitives=current["count"],direct_official_trace=False,heiti=image,
                  direction_difference=current["reverse"],weak_match=current["weak"],
                  same_code_local=cover,same_code_unconfirmed=no_cover,
                  repeated_names={a:b for a,b in counts.items() if b>1},
                  adjacent_observations=order_warning,external_gaps=scarcity,
                  strokes=sorted(set(record["strokes"])|watch|set(conflicts)),basis=record["basis"]+note)
