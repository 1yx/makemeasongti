"""Post-publication measurements for independent comparison, never a gate.

The labels are human observations, preserved before measurement. Work only
with stored pre- and post-edit geometry, not candidate lists, scores or test
features. The measurement window has physical size in a 100 px viewport.
"""
from collections import Counter,defaultdict
from itertools import combinations
from shapely.geometry import Point,LineString,box
from shapely.ops import unary_union,nearest_points
from draft_shapes5 import BOOK,ROOT,OUT,read,write,file_key,digest
from engine.outlines import shape,parse

UNIT=1024./100.


def q(x):
    return round(x,4)


def pick(p,expected):
    p=p.resolve()
    if "repairs" in p.parts or not p.is_relative_to(ROOT):raise ValueError("restricted source")
    assert digest(p.read_bytes())==expected
    return read(p)


def facts(a,b,line_a,line_b,native):
    contact=a.intersection(b)
    if contact.is_empty:
        u,v=nearest_points(a,b)
        x,y=.5*(u.x+v.x),.5*(u.y+v.y)
    else:
        u=contact.centroid
        x,y=u.x,u.y
    d=8.*UNIT
    area=box(x-d,y-d,x+d,y+d)
    outside=native.boundary.intersection(area.buffer(2.)).buffer(UNIT/10.,quad_segs=4)
    def local(shape):
        edge=shape.boundary.intersection(area)
        length=edge.length
        exposed=edge.intersection(outside).length
        return {"edge_px":q(length/UNIT),"native_edge_px":q(exposed/UNIT),
                "native_fraction":q(exposed/length) if length else None}
    return dict(shared_ink_px2=q(contact.area/UNIT**2),axis_inside_neighbor_px=[
        q(line_a.intersection(b).length/UNIT),q(line_b.intersection(a).length/UNIT)],
        local=[local(a),local(b)])


def changes(pre,post,idx):
    drops={i:pre[i].difference(post[i]) for i in idx}
    gains={i:post[i].difference(pre[i]) for i in idx}
    moved=unary_union(list(drops.values())).intersection(unary_union(list(gains.values())))
    delta=unary_union([pre[i].symmetric_difference(post[i]) for i in idx])
    return dict(edited_ink_px2=q(delta.area/UNIT**2),reassigned_px2=q(moved.area/UNIT**2),
                gain_px2={str(i+1):q(gains[i].area/UNIT**2) for i in idx},
                loss_px2={str(i+1):q(drops[i].area/UNIT**2) for i in idx})


def inspect(stage,k,record,pairs):
    raw=pick(BOOK/f"data/font-inputs/{ord(k):x}.json",record["source_font_sha256"])
    native=shape(parse(raw["path"]))
    initial=pick(ROOT/record["source"],record["source_sha256"])
    updated=pick(BOOK/stage/f"glyphs/{file_key(k)}.json",record["glyph_sha256"]) if record["changed"] else initial
    strokes=[{i:shape(parse(g["strokes"][i])) for i in range(len(g["strokes"]))} for g in (initial,updated)]
    ii=list(sorted({n-1 for n in record["changed_paths"]}))
    result=dict(changed=record["changed"],source_sha256=record["source_sha256"],glyph_sha256=record["glyph_sha256"],
                paths=record["changed_paths"],medians=record["changed_medians"],pairs=[],basis=record["basis"])
    for i,j in pairs:
        a,b=i-1,j-1
        pairdata={"strokes":[i,j]}
        for title,obj,s in zip(("before","after"),(initial,updated),strokes):
            lines=[LineString(obj["medians"][n]) for n in (a,b)]
            pairdata[title]=facts(s[a],s[b],*lines,native)
        result["pairs"].append(pairdata)
    if ii:
        result.update(changes(strokes[0],strokes[1],ii))
    return result


def run():
    records=read(OUT/"records.json")
    queue=read(OUT/"queue.json")
    refs=read(OUT/"plates/index.json")
    groups=defaultdict(list)
    observed={}
    for f in sorted((OUT/"visual").glob("batch*.json")):
        observed.update(read(f))
    rows={}
    for k,r in records.items():
        pairs=[tuple(p["pair"])for p in refs[k]["panels"]]
        if r["changed"]:
            i=read(OUT/r["evidence"][0])["proposal"]["sites"]
            pairs.extend((u["owner"],u["neighbor"]) for u in i)
        pairs=list(dict.fromkeys(pairs))
        row=inspect("shapes5",k,r,pairs)
        row.update(label=observed[k]["label"],tier=queue[k]["tier"])
        rows[k]=row
        if not r["changed"]:groups[row["label"]].append(k)
    examples=read(OUT/"examples.json")
    reference={}
    prior=read(BOOK/"shapes4/records.json")
    for k in examples["positive"]:
        if k in records and records[k]["changed"]:
            reference[k]=dict(rows[k],stage="shapes5")
        else:
            r=prior[k]
            sites=read(BOOK/"shapes4"/r["evidence"][0])["proposal"]["sites"]
            pairs=[(u["owner"],u["neighbor"])for u in sites]
            reference[k]=dict(inspect("shapes4",k,r,pairs),stage="shapes4")
    kept=len(rows)-sum(r["changed"]for r in rows.values())
    write(OUT/"comparison.json",dict(window_px=16,edge_proximity_px=.1,records=rows,
        groups={t:dict(count=len(v),keys="".join(v)) for t,v in groups.items()},
        controls=reference,records_sha256=digest((OUT/"records.json").read_bytes())))
    md=["# 内部转折逐笔对照","",
      f"本批可复查 {len(rows)} 字，保留 {kept} 字，提交 {len(rows)-kept} 份修订候选。以下分组来自原字与分笔图的人工对照。测量在选稿后进行，未用于切分或放行。","",
      "## 保留原因","", "| 交点外形 | 字数 | 例字及同类字 |","| --- | ---: | --- |"]
    for t,keys in sorted(groups.items(),key=lambda v:-len(v[1])):
        md.append(f"| {t} | {len(keys)} | {''.join(keys)} |")
    md.extend(["","## 保留原稿的实测样本","",
      "字面按 1024 单位映射到 100 像素。下表的重合量取两笔轮廓交集的总面积。原字边长仅统计以交点为中心、边长 16 像素的局部方框内，第一笔边缘距原字轮廓不超过 0.1 像素的部分。长度只用来描述露边，未用作判断门槛。","",
      "| 字 | 对照笔 | 重合量（平方像素） | 第一笔贴原墨边长（像素） | 第一笔局部边长（像素） | 实际外形 |","| --- | --- | ---: | ---: | ---: | --- |"])
    for k in examples["labels"]:
        r=rows[k]
        p=r["pairs"][0]
        m=p["before"]
        e=m["local"][0]
        md.append(f'| {k} | {p["strokes"][0]}、{p["strokes"][1]} | {m["shared_ink_px2"]:.3f} | {e["native_edge_px"]:.2f} | {e["edge_px"]:.2f} | {r["label"]} |')
    md.extend(["","## 修订前后对照","",
      "改动面积统计轮廓前后不同的区域，每处只计一次。转交面积只统计由一笔移除且由另一笔新增的区域。若只去掉本来已经由邻笔覆盖的材料，转交面积为零。","",
      "| 字 | 批次 | 修改轮廓的笔号 | 改动面积（平方像素） | 转交面积（平方像素） | 原字和相邻笔依据 |","| --- | --- | --- | ---: | ---: | --- |"])
    for k,r in reference.items():
        md.append(f'| {k} | {r["stage"]} | {"、".join(map(str,r["paths"]))} | {r["edited_ink_px2"]:.3f} | {r["reassigned_px2"]:.3f} | {r["basis"]} |')
    md.extend(["","## 阅读方法","",
        "竖头右侧圆肩、横折上方三角收锋和竖脚弧线若在原字外缘可直接看见，先沿露边追到接缝。短平脚只在撇与竖接面内重复，竖身和撇身各自连续时，不由这一小段推断整条直边都被切坏。","",
        "内部突枝需同时核对对侧笔。若竖侧长出与撇同向的三角，且撇首同处缺失，归还之后两者的方向、连续宽度和起收笔应同时恢复。三笔交接必须一起看，例如篂的竖脚分别落入横左端与撇首。","",
        "交叉贯穿、斜面贴合和尖端入邻笔的重合量可以相差很大。重合量小也可能是两笔刚好互补的错误边界。请对照分笔图、原墨和中线逐笔判断。","",
        "同目录 comparison.json 留有每字对应笔号、SHA、原墨露边、交集面积与中线落入邻笔的长度。样本图索引在对应批次的 evidence 及 plates 目录。"])
    (OUT/"comparison.md").write_text("\n".join(md)+"\n",encoding="utf8")
    print("retained",kept,"groups",len(groups),"changed",len(rows)-kept,"examples",len(reference))
    print("\n".join(line for line in md if line.startswith("| ")and "平方像素" not in line and "---"not in line))


if __name__=="__main__":
    run()
