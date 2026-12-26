"""Additional independent measurements on the published Song geometry.

Only serialized strokes, medians, font ink and outside references enter here.
Do not read a split, candidate rank, model label, repair log or QA status.
Keep all original findings. Resolve a conflict only with a second, recorded
measurement. A missing trajectory is not equivalent to a conflicting one.
"""
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from hashlib import sha256
import argparse
import os
import json
from pathlib import Path
import base64
import zlib
import numpy as np

from shapely.geometry import LineString
from engine.outlines import parse,shape
from engine.crossing_audit import crossing_risks
from engine.stem_audit import left_spur
from bench.book.corroboration import replay,layout,trunk,steep_support,conflicts,dot_change
from bench.book.end_coverage import end_coverage
from bench.book.exposed import changes_of_direction
from bench.book.passage import warnings as passages
from bench.book.ink_joints import (shaft_cap,inside_elbow,held_tip,serif_dot,
                                  joined_roof,roof_crossings)
from bench.book.standard_parts import support
from bench.book.cross_heads import crossing_start
from bench.book.edge_motion import enclosure
from bench.book.seams import (parted_heads,right_corner,serif_and_stem,
                              corner_under_sweep,crossed_frame,lower_foot)
from bench.book.flank_test import warnings as hidden_flanks
from bench.book.source_pairs import larger_rail,unpaired_insertion,shifted_pair
from bench.book.landings import rail_landing,oblique_corner,crossed_below,forked_drop
from bench.book.joins import warnings as terminal_checks,printed_joins
from engine.quad_audit import decide,compare_lines
from bench.book.sweep import exposed_tip,cross_once,fold_warnings
from bench.book.artifacts import file_key
from bench.book.independent import read,save,printed,sources,inspect,inspection_version
from bench.book.bulk_quad import reference,inspect as compare,version as quad_version
from bench.book.kage_check import data as kage_data,encoding,measure,stamp as kage_version
from bench.book.rails import rail_checks
from bench.book.pen_contacts import warnings as end_warnings

VISIBLE=Path("visible-standard")
PROOF=Path(os.environ.get("BOOK_PROOF","witnesses"))


def digest(data):
    return sha256(data).hexdigest()


def file_hash(f):
    return digest(Path(f).read_bytes())


@lru_cache(maxsize=1)
def components():
    return dict(inspection=inspection_version(),quad=quad_version(),kage=kage_version(),
                screen=file_hash(Path(__file__).with_name("screen.mjs")),
                kai=file_hash("external/kai/regular.ttf"))


@lru_cache(maxsize=1)
def version():
    root=Path(__file__).parent
    h=sha256()
    h.update(json.dumps(components(),sort_keys=True).encode())
    for p in (Path(__file__),root/"rails.py",root/"kage_check.py",root/"sweep.py",root/"pen_contacts.py",
              root/"exposed.py",root/"passage.py",root/"joins.py",
              root/"ink_joints.py",root/"standard_parts.py",root/"end_coverage.py",
              root/"component_motion.py",Path("external/kage/component-motions.json"),
              root/"edge_motion.py",root/"flank_test.py",root/"seams.py",root/"cross_heads.py",
              root/"source_pairs.py",root/"reference_atlas.py",root/"film_details.py",
              Path("external/printed/corners.json"),Path("external/printed/annotated-3.json"),
              root/"landings.py",root/"movie_reading.py",root/"print_motion.py",
              Path("external/printed/observed.json"),Path("external/printed/readings.json"),
              Path("external/printed/observation-sources.json"),
              Path("annex-b.json"),Path("external/printed-components.json"),
              root/"corroboration.py",root/"kage_order.py",
              Path("engine/crossing_audit.py"),Path("engine/stem_audit.py"),
              Path("external/kage/ordered.json"),Path("external/kage/ordered-regional.json"),
              root/"kage_components.py",root/"region_data.py",
              root/"bulk_quad.py",root/"independent.py",Path("engine/quad_audit.py"),
              Path("engine/outlines.py"),Path("input.json"),Path("order-reference.json"),
              Path("annex-c.json"),VISIBLE.with_suffix(".json"),*sorted(VISIBLE.glob("*.json"))):
        h.update(p.read_bytes())
    return h.hexdigest()


@lru_cache(maxsize=1)
def standards():
    keys=sources()[0]
    meta=read(VISIBLE.with_suffix(".json"))
    if meta["errors"] or meta["characters"]!=sum(bool(r["official"])for r in keys.values()):
        raise ValueError("印刷逐笔表不全")
    marks={}
    for f in VISIBLE.glob("*.json"):
        for k,v in read(f).items():
            if k in marks or len(v["marks"])!=len(keys[k]["official"]):
                raise ValueError("印刷逐笔表有重复或漏笔")
            marks[k]=(v["page"],v["marks"])
    if set(marks)!={k for k,v in keys.items()if v["official"]}:
        raise ValueError("规范字范围不完整")
    return marks,read("annex-c.json")["rows"]


@lru_cache(maxsize=1)
def outside_sources():
    return read("annex-b.json")["rows"],read("external/printed-components.json")


def describe(poly):
    x,y,a,b=poly.bounds
    c=poly.centroid
    return (c.x,-c.y,x,-b,a,-y)


def vector(line):
    return [round(float(b-a),2)for a,b in zip(line[0],line[-1])]


@lru_cache(maxsize=24)
def page_masks(n):
    return read(VISIBLE/f"{n}.json")


def printed_axis(encoded,line):
    """The long axis of the *visible*, isolated red mark must itself go
    from the lower left to the upper right. This check has no access to
    the typeface of the cut or the generator's predicted stroke name.
    """
    raw=np.frombuffer(zlib.decompress(base64.b64decode(encoded)),np.uint8)
    v,u=np.where(np.unpackbits(raw).reshape(80,80)>0)
    if len(u)<5:
        return
    values,axes=np.linalg.eigh(np.cov(np.vstack([u,-v])))
    x,y=axes[:,-1]
    dx,dy=vector(line)
    if x<0:
        x,y=-x,-y
    if min(x,y,dx,dy)<=0:
        return
    projection=(x*dx+y*dy)/np.hypot(dx,dy)
    ratio=values[1]/max(1.e-8,values[0])
    if ratio>2.25 and projection>.82:
        return dict(pixels=len(u),axis=[round(float(x),3),round(float(y),3)],
                    elongation=round(float(ratio),2),cos=round(float(projection),3))


def rising(kind,line,template,pair,number,printed=None):
    """A steep ti shares class 1 with horizontal strokes. Demand a second
    rising line with the same index, a similar angle and a forward match.
    An upgoing vertical, an ambiguous pair or a short backtrack cannot pass.
    """
    if (kind!="1" or pair.get("stroke")!=number or pair.get("ref")!=number
            or pair["cos"]<=.8 or pair["reverse"]<=pair["forward"]+.005
            or (not printed and pair["forward"]>.20)):
        return
    x,y=vector(line)
    a,b=vector(template)
    if min(x,y,a,b)<=0:
        return
    return dict(kind="提的双向对照",stroke=number,song=[x,y],reference=[a,b],pair=pair,printed=printed)


def kage_available(kg,code):
    return bool(kg.get("paired") and kg.get("order_consistent")
                and kg.get("classes")==code==kg.get("expected")
                and not kg.get("permuted") and not kg.get("reversed") and not kg.get("unclear")
                and len(kg.get("pairs",()))==len(code)
                and all(p["stroke"]==i==p["ref"] and p["cos"]>=.4 and
                        p["forward"]<=.22 and p["forward"]<p["reverse"]
                        for i,p in enumerate(kg["pairs"],1)))


def empty_only(quad):
    m=quad["measurement"]
    return bool(not quad.get("reference") and not m.get("pairs") and not m.get("ref_count")
                and not m.get("kai_patch_mismatch") and len(quad["issues"])==1
                and quad["issues"][0].get("axis")=="order"
                and not quad["issues"][0].get("block") and not quad["issues"][0].get("strokes"))


@lru_cache(maxsize=1)
def calibrated():
    return read("external/kage/ordered.json")["rows"]


@lru_cache(maxsize=1)
def regional():
    return read("external/kage/ordered-regional.json")["rows"]


def grounded_component(row):
    """Is a different order actually demanded by a printed component?"""
    for change in row.get("trace",()):
        entry=change.get("reading",{})
        order=entry.get("permutation",())
        if "page" in entry and order and order!=sorted(order):
            return True
    return False


def motion_source(kg,code,older,local):
    """Select by independent source authority before opening the Song paths.

    Full red-ink correspondences rank above isolated components. The
    original primitive order is preserved where it already satisfies
    the published sequence and the paper supplies no contrary evidence.
    """
    clean=kg.get("classes")==code==kg.get("expected")
    initial=(len(older.get("axes",()))==len(code) and older.get("code")==code)
    available=(len(local.get("axes",()))==len(code) and local.get("code")==code)
    if initial and older.get("page"):
        return older
    if available and ("page" in local.get("mapping",{}) or grounded_component(local)):
        return local
    if clean:
        return None
    if available:
        return local
    return older if initial else {}


@lru_cache(maxsize=1)
def slot_sources():
    return read("external/kage/component-motions.json")["rows"]


def forward_identity(pairs,n):
    return (len(pairs)==n and all(p["stroke"]==i==p.get("ref") and
            p["cos"]>=.4 and p["forward"]<=.22 and p["forward"]<p["reverse"]
            for i,p in enumerate(pairs,1)))


def corroborate_slot(frozen,code,medians,older,past,whole):
    """Check independently published readings in a fixed order.

    An unpaired KAGE font has no evidence of pen order. For a *paired*
    font, a claimed reversal or exchange has to recur at the same numbered
    pens in a direct comparison of the two external sources. A second
    drawing of the same movement may clarify its position. Two contradictory
    readings of the component order are insufficient in that case.
    """
    n=len(code)
    failed=[]
    for key in ("primary","secondary"):
        item=frozen.get(key,{})
        if item.get("code")!=code or len(item.get("axes",()))!=n:
            continue
        if whole and not item.get("mapping",{}).get("page"):
            continue
        axes=item["axes"]
        if not any(row.get("template") for row in item.get("trace",())):
            continue
        pairs=compare_lines(medians,axes)
        if not forward_identity(pairs,n):
            failed.append((axes,pairs))
            continue
        check=[]
        for previous,claims in ([(older,past)]if older else [])+failed:
            if len(previous)!=n or len(claims)!=n:
                break
            match=compare_lines(axes,previous)
            old=conflicts(claims,n,n)
            if len(match)!=n or conflicts(match,n,n)!=old:
                break
            check.append(dict(conflicts=sorted(old),external_pairs=match))
        else:
            provenance={k:v for k,v in item.items()if k!="axes"}
            provenance.update(reading=key,comparisons=check)
            return pairs,axes,provenance


@lru_cache(maxsize=1)
def observations():
    folder=Path("external/printed")
    record=read(folder/"observed.json")
    if (record["interpreter"]!=file_hash(Path(__file__).with_name("movie_reading.py"))
            or any(file_hash(f)!=h for f,h in record["sources"].items())):
        raise ValueError("外部逐笔图与读取程序版本不一致")
    return record["rows"]


def confirm_sequence(frozen,code,medians,previous,past):
    """Keep all old cross-font order and direction disagreements.

    The independent interpretation is frozen *before* comparison and must
    cover every pen. The older font sometimes draws in component order.
    When it is available, reproduce exactly that disagreement using only
    the two outside readings. An extra swapped stroke is still a failure.
    """
    axes=frozen.get("axes")
    if (not axes or frozen.get("code")!=code or len(axes)!=len(code)
            or len(medians)!=len(code)):
        return
    n=len(code)
    pairs=compare_lines(medians,axes)
    if not forward_identity(pairs,n):
        return
    info={k:v for k,v in frozen.items()if k!="axes"}
    if previous:
        if len(previous)!=n or len(past)!=n:
            return
        report=compare_lines(axes,previous)
        claimed=conflicts(past,n,n)
        reference_only=conflicts(report,n,n)
        if len(report)!=n or claimed-reference_only:
            return
        # A difference solely between references can be an oblique dot
        # leaning the other way. No conflict on the submitted file can
        # disappear here. Verify its vertical sense in all three drawings.
        lean=[]
        for tag,i,j in reference_only-claimed:
            if (tag!="direction" or not frozen.get("atlas") or
                    past[i-1].get("ref")!=i or medians[i-1][-1][1]>=medians[i-1][0][1]):
                return
            proof=dot_change(axes,previous,i,j,code,report[i-1])
            if not proof:
                return
            lean.append(proof)
        info.update(external_pairs=report,conflicts=sorted(claimed),reference_dots=lean)
    return pairs,axes,info


@lru_cache(maxsize=1)
def atlas():
    source=read("external/printed/annotated-3.json")
    if (source["interpreter"]!=file_hash(Path(__file__).with_name("reference_atlas.py"))
            or any(file_hash(f)!=h for f,h in source["versions"].items())):
        raise ValueError("外部逐笔标注或索引已变更")
    return source["rows"]


@lru_cache(maxsize=1)
def frame_corners():
    source=read("external/printed/corners.json")
    if (source["interpreter"]!=file_hash(Path(__file__).with_name("film_details.py"))
            or source["readings"]!=file_hash("external/printed/readings.json")):
        raise ValueError("逐帧转角资料已变更")
    return source["rows"]


def regional_axes(k,kg,code):
    item=motion_source(kg,code,calibrated().get(k,{}),regional().get(k,{}))
    if item is None:
        return encoding(kage_data()[0][k])[1]
    if item:
        return item["axes"]


def external_motion(k,kg,g,code):
    item=motion_source(kg,code,calibrated().get(k,{}),regional().get(k,{}))
    previous=None
    past=[]
    whole=False
    direct=None
    if item is None:
        if kage_available(kg,code):
            direct=kg["pairs"],None,{"rule":"字体原序与规范一致"}
            if k not in atlas():
                return direct
        previous=encoding(kage_data()[0][k])[1]
        past=kg.get("pairs",[])
    elif item:
        previous=item["axes"]
        past=compare_lines(g["medians"],previous)
        if forward_identity(past,len(code)):
            direct=past,previous,{t:v for t,v in item.items()if t!="axes"}
        whole=bool(item.get("page")or item.get("mapping",{}).get("page"))
    # Bind the external reference before comparing it to the candidate.
    sheet=larger_rail(atlas().get(k,{}),previous)
    if sheet and (confirmed:=confirm_sequence(sheet,code,g["medians"],previous,past)):
        return confirmed
    if direct:
        return direct
    observed=frame_corners().get(k) or observations().get(k,{})
    if observed.get("axes"):
        result=confirm_sequence(observed,code,g["medians"],previous,past)
        if result:
            return result
    return corroborate_slot(slot_sources().get(k,{}),code,g["medians"],previous,past,whole)


def caption(key,alignment):
    if alignment.get("atlas"):
        return "外部逐笔标注/"+alignment["atlas"]
    if alignment.get("url"):
        return "逐帧红墨/"+alignment["url"]
    if "reading" in alignment:
        return "部件逐笔对照/"+key
    return "GlyphWiki/"+key


def vertical_hook(line,match):
    """Judge the descent before the hook independently of the total span."""
    if not match or match["ref"]!=match["stroke"]:
        return
    a=np.asarray(line)
    bottom=a[:,1].argmin()
    if not 0<bottom<len(line)-1:
        return
    height=a[0,1]-a[bottom,1]
    lo=a[bottom,1]
    if height<65 or a[-1,1]-lo<10 or a[0,0]-a[-1,0]<65:
        return
    middle=trunk(line)
    if middle is None or match.get("cos",0)<=.4 or match.get("forward",1)>=match.get("reverse",0):
        return
    reach=a[0,1]-middle[-1,1]
    if (reach>=.40*height and np.ptp(middle[:,0])<.12*height and
            np.max(np.diff(a[bottom:,0]))<3 and np.min(np.diff(a[bottom:,1]))>=-3):
        return dict(kind="竖钩主段及出钩方向",stroke=match["stroke"],
                    descent=round(float(reach),1),tip=vector(a[bottom:]),
                    ref=match["ref"])


def inspect_evidence(k,g,primary,quad,kg):
    marks,annex=standards()
    inventory,author,_=sources()
    official=inventory[k]["official"]
    code=official or author[k]
    norm=annex.get(k,{})
    issues=[]
    resolved=[]
    metadata=dict(code=code,standard="GF0023" if official else "order.tsv",
                  annex_page=norm.get("page"),annex_serial=norm.get("serial"),
                  annex_code=norm.get("code"))
    result=dict(norm=metadata,issues=issues,corroborated=resolved,
                trajectory=quad.get("reference"),points=0)
    def flag(reason,strokes=(),**extra):
        issues.append(dict(kind=reason,strokes=list(strokes),**extra))
    if (g.get("char")!=k or len(g.get("strokes",()))!=len(code)
            or len(g.get("medians",()))!=len(code) or primary.get("count")!=len(code)):
        flag("成稿或笔数不符")
        return result
    if primary.get("pixels")!=[0,0]:
        flag("原墨复现异常")
    dispute=None
    if not official and (not norm or code!=norm["code"]):
        b,parts=outside_sources()
        form=parts["ids"].get(k,"")
        if len(form)==3 and norm:
            dispute=support(code,b.get(k),parts["components"].get(form[1]),
                            parts["components"].get(form[2]),form,norm["code"])
        if dispute:
            resolved.append(dict(dispute,alert="规范来源不一致"))
        else:
            flag("规范来源不一致")
    polys=[shape(parse(s))for s in g["strokes"]]
    if any(p.is_empty or not p.is_valid for p in polys):
        flag("轮廓退化")
        return result
    paths=[LineString(m)for m in g["medians"]]
    src=read(f"data/font-inputs/{ord(k):x}.json")
    paper=shape(parse(src["path"]))
    if paper.is_empty or not paper.is_valid:
        flag("原墨轮廓无效")
        return result
    # These two audits only compare finished edges to the original ink.
    # The cut-stage classifier and stroke names never enter this pass.
    for item in crossing_risks(polys,paper):
        issues.append(dict(kind=item.pop("rule"),**item))
    for i,(path,part)in enumerate(zip(paths,polys),1):
        if path.length<60 or path.bounds[2]-path.bounds[0]>.12*path.length:
            continue
        other=[(j,p)for j,p in enumerate(polys,1)if j!=i]
        spike=left_spur(part,other,paper)
        if spike:
            issues.append(dict(kind=spike.pop("rule"),strokes=[i],**spike))
    corners=None
    def roof(alert):
        nonlocal corners
        if corners is None:
            corners=list(roof_crossings(polys,paths,paper))
        return joined_roof(alert,corners,paths)

    def record(alert,proof):
        if proof:
            resolved.append(dict(proof,alert=alert))
        else:
            issues.append(alert)

    for e in changes_of_direction(polys,paths,paper):
        record(e,shaft_cap(e,polys,paths,paper) or inside_elbow(e,polys,paths,paper)
               or held_tip(e,polys,paths,paper) or roof(e) or right_corner(e,polys,paths,paper)
               or parted_heads(e,polys,paths,paper) or serif_and_stem(e,polys,paths,paper)
               or corner_under_sweep(e,polys,paths,paper) or crossed_frame(e,polys,paths,paper)
               or lower_foot(e,polys,paths,paper))
    for e in passages(polys,paths):
        proof=None
        if e["kind"]=="重叠区两笔未相交":
            proof=(roof(e) or rail_landing(e,polys,paths,paper) or
                   oblique_corner(e,polys,paths,paper) or crossed_below(e,polys,paths,paper)
                   or forked_drop(e,polys,paths,paper) or crossing_start(e,polys,paths,paper))
        record(e,proof)
    for e in terminal_checks(polys,paths,paper):
        record(e,serif_dot(e,polys,paths,paper) if e["kind"]=="横画中途沿端部斜切" else None)
    issues.extend(rail_checks(polys,g["medians"]))
    issues.extend(fold_warnings(polys,g["medians"],code))
    issues.extend(end_coverage(polys,g["medians"],code))
    for e in end_warnings(polys,g["medians"]):
        record(e,(rail_landing(e,polys,paths,paper) or crossing_start(e,polys,paths,paper))
               if e["kind"]=="端部重复用墨" else None)
    issues.extend(hidden_flanks(polys,paths,paper))
    if k in marks:
        page,visible=marks[k]
        metadata["page"]=page
        issues.extend(printed_joins(polys,paths,visible))
        discrepancy=printed([describe(poly)for poly in polys],visible)
        if discrepancy is None:
            flag("印刷逐笔图不全")
        elif discrepancy:
            for row in discrepancy:
                flag("可见红墨位置",row[:1],distance=row)
    shot=quad["measurement"]
    external=quad.get("reference")
    key=None
    normalized=None
    motion=None
    if empty_only(quad):
        motion=external_motion(k,kg,g,code)
        if not motion and not regional_axes(k,kg,code):
            motion=enclosure(atlas().get(k,{}),observations().get(k,{}),g,code,paper)
    if motion:
        # Keep the original masks and the full set of same-font checks.
        # The supplementary witness retains its own source and provenance.
        key=kg["glyph"]
        pairs,normalized,alignment=motion
        shot=dict(shot,pairs=pairs,ref_count=len(code))
        external=caption(key,alignment)
        result["trajectory"]=external
        resolved.append(dict(kind="补充逐笔骨架",glyph=key,code=code,alignment=alignment,
                             worst=max(p["forward"]for p in pairs),
                             smallest_cos=min(p["cos"]for p in pairs)))
    warnings=decide(shot)
    extra=None
    teaching=None
    # A discrepancy between references must reproduce, down to the actual
    # numbered pens, without using the Song output as either input.
    authority=(discrepancy==[]) if k in marks else (norm.get("code")==code or bool(dispute))
    if (not key and external and authority and not shot.get("kai_patch_mismatch")
            and (warnings or any(w[0]=="笔轴与笔类冲突"for w in primary["issues"]))):
        motion=external_motion(k,kg,g,code)
        teaching=reference()[1][k][2]
        if motion and teaching:
            comparison,paths2,alignment=motion
            extra=paths2 or encoding(kage_data()[0][k])[1]
            proof=(replay(shot,teaching,extra,comparison,code)
                   or unpaired_insertion(shot,teaching,extra,comparison,code))
            if not proof and alignment.get("atlas"):
                camera=observations().get(k,{})
                if camera.get("code")==code:
                    proof=shifted_pair(shot,teaching,extra,comparison,code,g["medians"],
                                       regional_axes(k,kg,code),camera["axes"])
                    if proof:
                        proof.update(recording=camera["sha256"],url=camera["url"])
            if proof:
                resolved.append(dict(glyph=kg["glyph"],reference=external,
                                     alignment=alignment,**proof))
                # Repeat the complete four-panel evaluation with the
                # normative skeleton, retaining all same-font checks.
                key=kg["glyph"]
                normalized=extra
                shot=dict(shot,pairs=comparison,ref_count=len(code))
                warnings=decide(shot)
                result["trajectory"]=caption(key,alignment)+" + "+external
            elif (len(warnings)==1 and warnings[0]["axis"]=="structure"
                  and not warnings[0].get("block") and shot.get("shape")):
                same=layout(shot,teaching,extra,[describe(p)for p in polys],
                            paths,metadata.get("page"),paper,polys,quad.get("wenkai"))
                if same:
                    resolved.append(dict(glyph=kg["glyph"],reference=external,alert=warnings[0],
                                         alignment=alignment,standard_pairs=comparison,**same))
                    warnings=[]
    for err in warnings:
        flag("四象限"+err["axis"],err["strokes"],detail=err["detail"])
    if not shot.get("shape") or not quad.get("wenkai"):
        flag("跨字体结构证据不足")
    if shot.get("pairs"):
        result["points"]=len(shot["pairs"])
    if not external or result["points"]!=len(code):
        if not any(row["kind"]=="四象限order" for row in issues):
            flag("缺逐笔轨迹")
    for reason,i,*evidence in primary["issues"]:
        if reason=="中线漏段":
            cap=exposed_tip(polys[i-1],g["medians"][i-1],paper)
            if cap:
                resolved.append(dict(kind="原墨支持的收锋",stroke=i,**cap))
                continue
        if reason=="中线共走":
            joint=cross_once(g["medians"],i,evidence[0])
            if joint:
                resolved.append(dict(kind="中线横向单次相交",strokes=[i,evidence[0]],**joint))
                continue
            alert=dict(kind=reason,strokes=[i,evidence[0]])
            if proof:=roof(alert):
                record(alert,proof)
                continue
        if (reason=="笔轴与笔类冲突" and code[i-1]=="2" and
                shot["ref_count"]==len(code) and len(shot["pairs"])==len(code)):
            turning=vertical_hook(g["medians"][i-1],shot["pairs"][i-1])
            if turning:
                resolved.append(turning)
                continue
        if reason=="规范笔位" and k in marks and discrepancy==[]:
            resolved.append(dict(kind="规范印刷层对照",stroke=i,page=page,original=evidence))
            continue
        if (reason=="笔轴与笔类冲突" and external and code[i-1]=="1"
                and len(shot.get("pairs",()))==len(code) and shot["ref_count"]==len(code)):
            if key:
                ref=normalized or encoding(kage_data()[0][k])[1]
            else:
                ref=reference()[1][k][2]
            ink=None
            if k in marks and discrepancy==[]:
                mask=page_masks(page)[k]["masks"][i-1]
                ink=printed_axis(mask,g["medians"][i-1])
            proof=rising(code[i-1],g["medians"][i-1],ref[i-1],shot["pairs"][i-1],i,ink)
            if not proof and extra and teaching and len(teaching)==len(code):
                original_pair=quad["measurement"]["pairs"][i-1]
                if (original_pair.get("ref")==i and original_pair.get("cos",0)>.55
                        and original_pair["forward"]<original_pair["reverse"]):
                    proof=steep_support(g["medians"][i-1],teaching[i-1],extra[i-1],i)
                    if proof:
                        proof.update(glyph=kg["glyph"],alignment=alignment)
            if proof:
                resolved.append(proof)
                continue
        flag(reason,[i] if i else [],detail=evidence)
    return result


def screen_findings(screen,source,font):
    if (screen.get("sha256")!=source or screen.get("version")!=components()["screen"]
            or screen.get("source")!=font or screen.get("font")!=components()["kai"]):
        raise ValueError("网页复验用字或字体版本不一致")
    if any(screen.get(mode,{}).get(t)!=0 for mode in ("normal","area")for t in ("loss","added")):
        return [dict(kind="网页尺寸缺墨或溢出",strokes=[])]
    return []


def test_record(r):
    f=Path(r["file"])
    if r["sha256"]!=file_hash(f):
        raise ValueError("测试样本版本不符")
    k=r["char"]
    g=read(f)
    primary=inspect(k,f)
    _,quad=compare((k,f))
    kg=measure(g,kage_data()[0][k],kage_data()[1][k])
    screen=read(Path("contrast/screens")/r["group"]/(file_key(k)+".json"))
    flags=screen_findings(screen,r["sha256"],primary["font_sha256"])
    return inspect_evidence(k,g,primary,quad,kg)["issues"]+flags


def proofs(args):
    k,path=args
    name=file_key(k)+".json"
    files={v:Path(v)/name for v in ("inspection","quad","kage-check","screen")}
    raw=Path(path).read_bytes()
    source=digest(raw)
    target=PROOF/name
    evidence={t:f.read_bytes()for t,f in files.items()}
    signatures={t:digest(b)for t,b in evidence.items()}
    if target.exists():
        old=read(target)
        if old.get("sha256")==source and old["version"]==version() and old["inputs"]==signatures:
            return k,old
    primary,quad,kg,screen=[json.loads(v)for v in evidence.values()]
    expected=components()
    if (primary.get("inspector")!=expected["inspection"] or quad.get("inspector")!=expected["quad"]
            or kg.get("version")!=expected["kage"]):
        raise ValueError("上游复验依据已变更 "+k)
    if any(d.get("sha256")!=source for d in [primary,quad,kg,screen]):
        return k,dict(issues=[dict(kind="上游版本已替换")])
    result=inspect_evidence(k,json.loads(raw),primary,quad,kg)
    source_path=Path(f"data/font-inputs/{ord(k):x}.json")
    if primary["font_sha256"]!=file_hash(source_path) or screen["source"]!=primary["font_sha256"]:
        result["issues"].append(dict(kind="原字版本不一致",strokes=[]))
    if quad["masks"]!=file_hash(Path("masks")/name):
        result["issues"].append(dict(kind="参照字体掩膜改变",strokes=[]))
    result["issues"].extend(screen_findings(screen,source,primary["font_sha256"]))
    result.update(sha256=source,version=version(),inputs=signatures,
                  original=primary["font_sha256"],masks=quad["masks"],
                  screen={q:screen[q]for q in ("normal","area")})
    save(target,result)
    return k,result


def run(path,jobs):
    PROOF.mkdir(exist_ok=True)
    files=read(path)
    stats=Counter()
    issues=Counter()
    status=Path("progress")/"witness.json"
    status.parent.mkdir(exist_ok=True)
    def report(i,keys):
        save(status,dict(name="规范与逐笔复验",done=i,total=len(files),keys=keys,batch=True))
    keys="".join(files)
    report(0,keys[:8])
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        for i,(k,d) in enumerate(pool.map(proofs,files.items(),chunksize=24),1):
            stats["checked"]+=1
            stats["clean"]+=not d["issues"]
            stats["corroborated"]+=bool(d.get("corroborated"))
            stats["additional"]+=str(d.get("trajectory")).startswith(("GlyphWiki/","部件逐笔对照/","逐帧红墨/","外部逐笔标注/"))
            issues.update(set(r["kind"]for r in d["issues"]))
            if i%96==0:
                report(i,keys[i:i+8])
            if i%1000==0:
                print(i,k,stats["clean"],flush=True)
    report(len(files),"")
    save(PROOF.with_suffix(".json"),dict(version=version(),counts=stats,issues=issues))
    print(stats,issues,flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest",type=Path)
    cli.add_argument("-j",type=int,default=2)
    cli.add_argument("--contrast")
    cli.add_argument("--out",type=Path,default=PROOF)
    opt=cli.parse_args()
    PROOF=opt.out
    os.environ["BOOK_PROOF"]=str(PROOF)
    if opt.contrast:
        from bench.book.contrast import evaluate
        evaluate(opt.contrast,test_record)
    else:
        run(opt.manifest,opt.j)
