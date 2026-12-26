"""Summarize reviewed batches in isolated records, retaining uncertainty and document hashes."""
from argparse import ArgumentParser
from collections import Counter
from pathlib import Path

from order_roll import (
    BOOK, ROOT, FINAL, ORDER, CROSS, QUADRANT, PRINTED, OTHER, digest, inspect, omit, read, save, slot
)
from engine.outlines import shape, parse
from shapely.ops import unary_union


def masks(g):
    return unary_union([shape(parse(s)) for s in g["strokes"]])


def detail(ev, extra):
    strokes = ev["strokes"]
    ids = {i for flagged in ev["signals"].values() for i in flagged}
    ids.update(extra)
    position = max(strokes,key=lambda s:s.get("location",0))
    outside = max(s["outside"] for s in strokes)
    if ev["page"]:
        basis=(f"GF 第 {ev['page']} 页共 {len(strokes)} 笔，印刷笔位与落盘轮廓的相对中心差最大"
               f"在第{position['stroke']}笔，约为字框的{position['location']:.1%}。")
    else:
        basis=f"表外作者码 {ev['code']}，共 {len(strokes)} 笔，缺少规范逐笔图。"
    if ev["catalog_code"] != ev["code"]:
        basis+="部件表笔顺码与笔顺来源有差异，保留复核。"
    if ids:
        lines = []
        for i in sorted(ids):
            d=strokes[i-1]
            start=tuple(round(e) for e in d["start"])
            end=tuple(round(e) for e in d["end"])
            lines.append(f"第{i}笔{d['name']} {start}→{end}")
        basis+="、".join(lines)+"。"
    if ev["kai"]:
        basis+=f"另有 {ev['kai']} 楷样 {ev['kai_count']} 笔。"
    if ev["heiti"]:
        basis+=f"黑体轮廓对照见批次记录。"
    if outside>.01:
        basis+=f"中线超出自身轮廓的最大长度 {outside:.2f}px。"
    return sorted(ids),basis


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("--through",type=int,required=True)
    opt=parser.parse_args()
    groups=read(ORDER)[:opt.through]
    if len(groups)!=opt.through:
        raise ValueError("尚未生成该批次")
    receipts=read(ROOT/"changes.json") if (ROOT/"changes.json").exists() else {}
    supplemental=read(ROOT/"notes.json") if (ROOT/"notes.json").exists() else {}
    blocked=omit()
    findings=read(BOOK/"order/font_all.json")
    results={}
    revised={}
    if OTHER:
        from order_external_report import evidence as observed
        annex=read(BOOK/"annex-c.json")["rows"]
        codes=read(BOOK/"order-reference.json")["codes"]
    if QUADRANT:
        alerts=read(FINAL/"alerts.json")
        annex=read(BOOK/"annex-c.json")["rows"]
        codes=read(BOOK/"order-reference.json")["codes"]
        gf=read(ROOT/"gf.json")
    if PRINTED:
        source_meta=read(BOOK/"visible-standard.json")
        page_versions={}
    for n,keys in enumerate(groups,1):
        folder=slot(n)
        evidence=read(folder/"evidence.json")
        if OTHER:
            external=read(folder/"elements.json")
        if PRINTED:
            overlay=read(folder/"red.json")
        kai=read(folder/"kai.json")
        hei=read(folder/"heiti.json")
        parts=read(folder/"part-positions.json") if (folder/"part-positions.json").exists() else {}
        turns=read(folder/"turns.json") if (folder/"turns.json").exists() else {}
        if set(evidence)!=set(keys):
            raise ValueError("字表不全")
        for k in keys:
            if k in blocked:
                continue
            baseline=evidence[k]
            revised_file=ROOT/f"glyphs/{k}.json"
            source=FINAL/f"glyphs/{k}.json"
            if digest(source)!=baseline["sha256"]:
                raise ValueError("原稿已变化 "+k)
            published=read(FINAL/f"versions/{k}.json")["source"] if CROSS else str(source)
            if CROSS and digest(Path(published))!=baseline["sha256"]:
                raise ValueError("上游原稿已变化 "+k)
            ev=baseline
            edited=[]
            decision=supplemental.get(k,"")
            if k in receipts:
                receipt=receipts[k]
                if receipt["source_sha256"]!=digest(source) or receipt["sha256"]!=digest(revised_file):
                    raise ValueError("改稿版本不一致 "+k)
                g,prev=read(revised_file),read(source)
                edited=[i+1 for i in range(len(g["strokes"])) if any(g[f][i]!=prev[f][i] for f in ("strokes","medians"))]
                if not edited:
                    raise ValueError("空修订 "+k)
                _,ev=inspect((k,kai.get(k),hei.get(k),True))
                decision=receipt["basis"]+decision
                delta=(100/1024)**2*masks(g).symmetric_difference(masks(prev)).area
                revised[k]=dict(ev,ink_change=round(delta,8),changes=edited)
            turned={row["stroke"] for row in turns.get(k,[])}
            ids,basis=detail(ev,set(edited)|turned|{i for l in baseline["signals"].values()for i in l})
            references=parts.get(k,[])
            contrary=[item["strokes"] for item in references if item["opposite"]]
            if references:
                sample=max(references,key=lambda item:(item["opposite"],item["support"]))
                i,j=sample["strokes"]
                char,page,x,y=sample["example"]
                axis="横坐标" if sample["axis"]=="x" else "纵坐标"
                basis+=(f"原稿另查到{len(references)}组部件局部笔位，"
                        f"第{j}笔的轮廓框中心{axis}减第{i}笔为{sample['offset']:+.1f}单位，"
                        f"对照例见 GF 第{page}页「{char}」第{x}、{y}笔。")
                if contrary:
                    basis+=f"原稿有{len(contrary)}组与印刷样本方向不同，留作复查。"
            results[k]=dict(
                batch=n, source=published, changed=bool(edited), changed_strokes=edited,
                status="修订候选" if edited else "待独立复核",
                kind="笔画归属与中线", basis=decision+basis, strokes=ids,
                page=ev["page"], official=ev["code"] if ev["page"] else None,
                count=len(ev["strokes"]), source_sha256=baseline["sha256"], draft_sha256=ev["draft_sha256"],
                font_issue=k in findings, font_evidence=findings.get(k,dict(outline_sha256=ev["native"],marks=[])),
                evidence=str(folder/"evidence.json"), extra_px2=ev["outline_extra"],missing_px2=ev["outline_missing"],
                component_evidence=str(folder/"part-positions.json") if references else None,
                component_pairs=len(references), component_opposite=contrary,
                turn_evidence=str(folder/"turns.json") if turned else None,
                source_signals=baseline["signals"], kai_count=ev["kai_count"],
            )
            if OTHER:
                observed(k,results[k],ev,folder,external[k],annex,codes,references,edited,g if edited else None)
            if QUADRANT:
                issue=alerts[k]
                if issue["source_sha256"]!=baseline["sha256"] or issue["reference_sha256"]!=kai[k]["sha256"]:
                    raise ValueError("版本证据不一致 "+k)
                ref=kai[k]["medians"]
                row=annex.get(k)
                focus=sorted({i for z in issue["issues"] for i in z["strokes"]})
                tag=issue["focus"]
                detail_rows=[]
                for i in focus:
                    pen=ev["strokes"][i-1]
                    sample=ref[i-1] if i<=len(ref) else None
                    detail_rows.append(dict(stroke=i,name=pen["name"],start=pen["start"],end=pen["end"],
                        box=pen["bbox"],gf_position=pen.get("nearest"),
                        kai_start=sample[0] if sample else None,kai_end=sample[-1] if sample else None))
                results[k].update(kind=tag+"差异",strokes=sorted(set(ids)|set(focus)),author=codes.get(k),
                    gb25741=row,gf_cells=gf.get(k),trace_comparison=detail_rows,ref_source=kai[k]["source"],
                    ref_file=kai[k]["file"],ref_sha256=kai[k]["sha256"],source_alert=issue,
                    comparison=str(folder/"compare.png"))
                if row:
                    results[k]["basis"]+=f"GB/T 25741 附录 C 第{row['page']}页第{row['column']}栏第{row['serial']}项为{row['code']}。"
            if PRINTED:
                obs=overlay[k]
                page=obs["page"]
                path=BOOK/f"visible-standard/{page}.json"
                if page not in page_versions:
                    page_versions[page]=digest(path)
                if page_versions[page]!=obs["page_sha256"] or obs["source_sha256"]!=baseline["sha256"]:
                    raise ValueError("规范页或稿本版本不一致 "+k)
                original=obs["strokes"]
                far=max(original,key=lambda z:z["median_p90"])
                work=obs
                if edited:
                    from order_overlay import compare
                    work,_=compare(k,read(revised_file),read(path)[k])
                    save(ROOT/f"recheck/{k}.json",dict(work,sha256=results[k]["draft_sha256"]))
                    results[k]["candidate_measurements"]=str(ROOT/f"recheck/{k}.json")
                total=sum(s["red_pixels"]for s in original)
                results[k].update(kind="规范逐笔图与运笔方向",red_evidence=str(folder/"red.json"),
                    gf_mask_file=str(path),gf_mask_sha256=obs["page_sha256"],gf_pdf_sha256=source_meta["pdf_sha256"],
                    comparison=str(folder/"compare.png"),red_pixels=total,red_reciprocal=work["reciprocal"],
                    gf_measurements=len(original),red_peak=far)
                results[k]["basis"]+=(f"原稿与原页共{total}个可见红墨点对照。各自字框归一为100，"
                       f"第{far['stroke']}笔中线到印刷红墨的第90百分位距离最大，约{far['median_p90']:.1f}。"
                       f"起止方向另据该笔笔类及宋体原墨核对。")
    save(ROOT/"revisions.json",revised)
    save(ROOT/"records.json",results)
    summary=dict(documents=len(results),revised=len(revised),batches=opt.through,
                 reserved=sorted(set("".join(groups))&blocked),
                 gf=sum(bool(v["page"]) for v in results.values()),kai=sum(bool(v["kai_count"]) for v in results.values()),
                 signals=dict(Counter(s for v in results.values()for s in v["source_signals"])),
                 max_change_px2=max((v["ink_change"] for v in revised.values()),default=0),
                 revised_outside_px=max((d["outside"] for v in revised.values()for d in v["strokes"]),default=0),
                 max_extra_px2=max(v["extra_px2"] for v in results.values()),
                 max_missing_px2=max(v["missing_px2"] for v in results.values()),
                 records_sha256=digest(ROOT/"records.json"))
    save(ROOT/"summary.json",summary)
    print(summary)


if __name__=="__main__":
    main()
