"""Index side-by-side observations separately from the immutable reference index."""
from draft_shapes9 import OUT,BOOK,read,write,file_key,sig
from draft_shapes2_rebase import latest,ROOT


def publish():
    bundle=read(OUT/"bundle.json")
    assert sig(OUT/"index.json")==bundle["index_sha256"]
    q=read(OUT/"index.json")
    side=read(OUT/"crosscheck.json")
    notes=read(OUT/"observations.json")
    deferred=read(OUT/"deferred.json")
    assert set(side)==set(notes)
    assert set(side)|set(deferred)==set(q)
    paths=latest(side)
    rows={}
    report=["# 外部逐笔参照与现稿对照","",
       "先用外部资料生成整字参照，完成外部图板复查并锁定指纹。随后才打开现稿。"
       "全字笔画编号从 1 起。外部图板和现稿对照均为红起绿止，坐标横向右、纵向上。"
       "本表说明可查证的笔位与方向，不授予通过或豁免。","",
       f"外部整字 {len(q)} 份，共 {bundle['total']} 笔。已核对现稿 {len(side)} 字。"
       f"另有 {len(deferred)} 字另行处理。",""]
    for k,v in side.items():
        src=paths[k]
        assert "repairs"not in src.parts and src.is_relative_to(ROOT)
        assert sig(src)==v["source_sha256"]
        assert sig(BOOK/f"data/font-inputs/{ord(k):x}.json")==v["source_font_sha256"]
        d=q[k]
        assert sig(OUT/d["path"])==d["sha256"]
        assert sig(OUT/d["origin"])==d["origin_sha256"]
        assert sig(OUT/v["sheet"])==v["sheet_sha256"]
        assert sig(OUT/"bundle.json")==v["bundle_sha256"]
        u=bundle["rows"][k]
        detail=f"external-reviews/{file_key(k)}.json"
        assert sig(OUT/detail)==u["review_sha256"]
        proof=read(OUT/detail)
        checks=[i["pen"]for i in v["strokes"]if i["source_outside"]>.01 or not i["simple"]]
        h=v["source_sha256"]
        frames=[detail,u["plate"]["path"],v["sheet"],d["origin"],d["path"]]
        rows[k]=dict(source=v["source"],source_sha256=h,source_glyph_sha256=h,glyph_sha256=h,
          source_font_sha256=v["source_font_sha256"],source_is_current_path=True,
          changed=False,changed_paths=[],changed_medians=[],browser_modified=v["browser_modified"],
          reviewed_visual=proof["strokes"],strokes=proof["strokes"],count=d["count"],reference=d,
          external_sha256=d["sha256"],bundle_sha256=v["bundle_sha256"],limits=proof["limits"],
          display_delta=v["display_delta"],basis=notes[k],comparison=v["sheet"],evidence=frames,
          scope="外部逐笔实样、整字参照及主行方向复查",status="附外部参照，保留父稿",further_geometry=checks)
        report.extend([f'## {k}  U+{ord(k):04X}',"",proof["basis"],"",proof["limits"],"",notes[k],"",
             f'[整字实样]({d["path"]}) · [逐笔来源]({d["origin"]}) · [外部图板]({frames[1]}) · [现稿对照]({v["sheet"]})',""])
    write(OUT/"records.json",rows)
    summary=dict(reviewed=len(rows),pens=sum(v["count"]for v in rows.values()),deferred=len(deferred),
                 changed=0,display_diffs=[k for k,v in rows.items()if any(v["display_delta"])],
                 geometry={k:v["further_geometry"]for k,v in rows.items()if v["further_geometry"]},
                 records_sha256=sig(OUT/"records.json"),index_sha256=bundle["index_sha256"],
                 bundle_sha256=sig(OUT/"bundle.json"))
    write(OUT/"summary.json",summary)
    (OUT/"comparison.md").write_text("\n".join(report)+"\n",encoding="utf-8")
    print(summary)


if __name__=="__main__":
    publish()
