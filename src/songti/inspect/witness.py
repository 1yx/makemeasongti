"""Additional independent measurements on the published Song geometry.

Only serialized strokes, medians, font ink and outside references enter here.
Do not read a split, candidate rank, model label, repair log or QA status.
Keep all original findings. Resolve a conflict only with a second, recorded
measurement. A missing trajectory is not equivalent to a conflicting one.
"""

from shapely.geometry import LineString

from songti.geometry import parse, shape
from songti.inspect.bulk_quad import reference
from songti.inspect.corroboration import layout, replay, steep_support
from songti.inspect.cross_heads import crossing_start
from songti.inspect.crossing_audit import crossing_risks
from songti.inspect.edge_motion import enclosure
from songti.inspect.end_coverage import end_coverage
from songti.inspect.exposed import changes_of_direction
from songti.inspect.flank_test import warnings as hidden_flanks
from songti.inspect.independent import printed, sources
from songti.inspect.ink_joints import (
    held_tip,
    inside_elbow,
    joined_roof,
    roof_crossings,
    serif_dot,
    shaft_cap,
)
from songti.inspect.joins import printed_joins
from songti.inspect.joins import warnings as terminal_checks
from songti.inspect.kage_check import data as kage_data
from songti.inspect.kage_check import encoding
from songti.inspect.landings import crossed_below, forked_drop, oblique_corner, rail_landing
from songti.inspect.motion import (
    atlas,
    caption,
    describe,
    empty_only,
    external_motion,
    observations,
    outside_sources,
    page_masks,
    printed_axis,
    regional_axes,
    rising,
    standards,
    vertical_hook,
)
from songti.inspect.passage import warnings as passages
from songti.inspect.pen_contacts import warnings as end_warnings
from songti.inspect.quad_audit import decide
from songti.inspect.rails import rail_checks
from songti.inspect.resources import source as read
from songti.inspect.seams import (
    corner_under_sweep,
    crossed_frame,
    lower_foot,
    parted_heads,
    right_corner,
    serif_and_stem,
)
from songti.inspect.source_pairs import shifted_pair, unpaired_insertion
from songti.inspect.standard_parts import support
from songti.inspect.stem_audit import left_spur
from songti.inspect.sweep import cross_once, exposed_tip, fold_warnings


def inspect_evidence(k, g, primary, quad, kg):
    marks, annex = standards()
    inventory, author, _ = sources()
    official = inventory[k]["official"]
    code = official or author[k]
    norm = annex.get(k, {})
    issues = []
    resolved = []
    metadata = dict(
        code=code,
        standard="GF0023" if official else "order.tsv",
        annex_page=norm.get("page"),
        annex_serial=norm.get("serial"),
        annex_code=norm.get("code"),
    )
    result = dict(
        norm=metadata,
        issues=issues,
        corroborated=resolved,
        trajectory=quad.get("reference"),
        points=0,
    )

    def flag(reason, strokes=(), **extra):
        issues.append(dict(kind=reason, strokes=list(strokes), **extra))

    if (
        g.get("char") != k
        or len(g.get("strokes", ())) != len(code)
        or len(g.get("medians", ())) != len(code)
        or primary.get("count") != len(code)
    ):
        flag("成稿或笔数不符")
        return result
    if primary.get("pixels") != [0, 0]:
        flag("原墨复现异常")
    dispute = None
    if not official and (not norm or code != norm["code"]):
        b, parts = outside_sources()
        form = parts["ids"].get(k, "")
        if len(form) == 3 and norm:
            dispute = support(
                code,
                b.get(k),
                parts["components"].get(form[1]),
                parts["components"].get(form[2]),
                form,
                norm["code"],
            )
        if dispute:
            resolved.append(dict(dispute, alert="规范来源不一致"))
        else:
            flag("规范来源不一致")
    polys = [shape(parse(s)) for s in g["strokes"]]
    if any(p.is_empty or not p.is_valid for p in polys):
        flag("轮廓退化")
        return result
    paths = [LineString(m) for m in g["medians"]]
    src = read(f"font-inputs/{ord(k):x}.json")
    paper = shape(parse(src["path"]))
    if paper.is_empty or not paper.is_valid:
        flag("原墨轮廓无效")
        return result
    # These two audits only compare finished edges to the original ink.
    # The cut-stage classifier and stroke names never enter this pass.
    for item in crossing_risks(polys, paper):
        issues.append(dict(kind=item.pop("rule"), **item))
    for i, (path, part) in enumerate(zip(paths, polys), 1):
        if path.length < 60 or path.bounds[2] - path.bounds[0] > 0.12 * path.length:
            continue
        other = [(j, p) for j, p in enumerate(polys, 1) if j != i]
        spike = left_spur(part, other, paper)
        if spike:
            issues.append(dict(kind=spike.pop("rule"), strokes=[i], **spike))
    corners = None

    def roof(alert):
        nonlocal corners
        if corners is None:
            corners = list(roof_crossings(polys, paths, paper))
        return joined_roof(alert, corners, paths)

    def record(alert, proof):
        if proof:
            resolved.append(dict(proof, alert=alert))
        else:
            issues.append(alert)

    for e in changes_of_direction(polys, paths, paper):
        record(
            e,
            shaft_cap(e, polys, paths, paper)
            or inside_elbow(e, polys, paths, paper)
            or held_tip(e, polys, paths, paper)
            or roof(e)
            or right_corner(e, polys, paths, paper)
            or parted_heads(e, polys, paths, paper)
            or serif_and_stem(e, polys, paths, paper)
            or corner_under_sweep(e, polys, paths, paper)
            or crossed_frame(e, polys, paths, paper)
            or lower_foot(e, polys, paths, paper),
        )
    for e in passages(polys, paths, paper):
        proof = None
        if e["kind"] == "重叠区两笔未相交":
            proof = (
                roof(e)
                or rail_landing(e, polys, paths, paper)
                or oblique_corner(e, polys, paths, paper)
                or crossed_below(e, polys, paths, paper)
                or forked_drop(e, polys, paths, paper)
                or crossing_start(e, polys, paths, paper)
            )
        record(e, proof)
    for e in terminal_checks(polys, paths, paper):
        record(e, serif_dot(e, polys, paths, paper) if e["kind"] == "横画中途沿端部斜切" else None)
    issues.extend(rail_checks(polys, g["medians"]))
    issues.extend(fold_warnings(polys, g["medians"], code))
    issues.extend(end_coverage(polys, g["medians"], code))
    for e in end_warnings(polys, g["medians"]):
        record(
            e,
            (rail_landing(e, polys, paths, paper) or crossing_start(e, polys, paths, paper))
            if e["kind"] == "端部重复用墨"
            else None,
        )
    issues.extend(hidden_flanks(polys, paths, paper))
    if k in marks:
        page, visible = marks[k]
        metadata["page"] = page
        issues.extend(printed_joins(polys, paths, visible))
        discrepancy = printed([describe(poly) for poly in polys], visible)
        if discrepancy is None:
            flag("印刷逐笔图不全")
        elif discrepancy:
            for row in discrepancy:
                flag("可见红墨位置", row[:1], distance=row)
    shot = quad["measurement"]
    external = quad.get("reference")
    key = None
    normalized = None
    motion = None
    if empty_only(quad):
        motion = external_motion(k, kg, g, code)
        if not motion and not regional_axes(k, kg, code):
            motion = enclosure(atlas().get(k, {}), observations().get(k, {}), g, code, paper)
    if motion:
        # Keep the original masks and the full set of same-font checks.
        # The supplementary witness retains its own source and provenance.
        key = kg["glyph"]
        pairs, normalized, alignment = motion
        shot = dict(shot, pairs=pairs, ref_count=len(code))
        external = caption(key, alignment)
        result["trajectory"] = external
        resolved.append(
            dict(
                kind="补充逐笔骨架",
                glyph=key,
                code=code,
                alignment=alignment,
                worst=max(p["forward"] for p in pairs),
                smallest_cos=min(p["cos"] for p in pairs),
            )
        )
    warnings = decide(shot)
    extra = None
    teaching = None
    # A discrepancy between references must reproduce, down to the actual
    # numbered pens, without using the Song output as either input.
    authority = (discrepancy == []) if k in marks else (norm.get("code") == code or bool(dispute))
    if (
        not key
        and external
        and not shot.get("invalid")
        and authority
        and not shot.get("kai_patch_mismatch")
        and (warnings or any(w[0] == "笔轴与笔类冲突" for w in primary["issues"]))
    ):
        motion = external_motion(k, kg, g, code)
        teaching = reference()[1][k][2]
        if motion and teaching:
            comparison, paths2, alignment = motion
            extra = paths2 or encoding(kage_data()[0][k])[1]
            proof = replay(shot, teaching, extra, comparison, code) or unpaired_insertion(
                shot, teaching, extra, comparison, code
            )
            if not proof and alignment.get("atlas"):
                camera = observations().get(k, {})
                if camera.get("code") == code:
                    proof = shifted_pair(
                        shot,
                        teaching,
                        extra,
                        comparison,
                        code,
                        g["medians"],
                        regional_axes(k, kg, code),
                        camera["axes"],
                    )
                    if proof:
                        proof.update(recording=camera["sha256"], url=camera["url"])
            if proof:
                resolved.append(
                    dict(glyph=kg["glyph"], reference=external, alignment=alignment, **proof)
                )
                # Repeat the complete four-panel evaluation with the
                # normative skeleton, retaining all same-font checks.
                key = kg["glyph"]
                normalized = extra
                shot = dict(shot, pairs=comparison, ref_count=len(code))
                warnings = decide(shot)
                result["trajectory"] = caption(key, alignment) + " + " + external
            elif (
                len(warnings) == 1
                and warnings[0]["axis"] == "structure"
                and not warnings[0].get("block")
                and shot.get("shape")
            ):
                same = layout(
                    shot,
                    teaching,
                    extra,
                    [describe(p) for p in polys],
                    paths,
                    metadata.get("page"),
                    paper,
                    polys,
                    quad.get("wenkai"),
                )
                if same:
                    resolved.append(
                        dict(
                            glyph=kg["glyph"],
                            reference=external,
                            alert=warnings[0],
                            alignment=alignment,
                            standard_pairs=comparison,
                            **same,
                        )
                    )
                    warnings = []
    for err in warnings:
        flag("四象限" + err["axis"], err["strokes"], detail=err["detail"])
    if not shot.get("shape") or not quad.get("wenkai"):
        flag("跨字体结构证据不足")
    if shot.get("pairs"):
        result["points"] = len(shot["pairs"])
    if not external or result["points"] != len(code):
        if not any(row["kind"] == "四象限order" for row in issues):
            flag("缺逐笔轨迹")
    for reason, i, *evidence in primary["issues"]:
        if reason == "中线漏段":
            cap = exposed_tip(polys[i - 1], g["medians"][i - 1], paper)
            if cap:
                resolved.append(dict(kind="原墨支持的收锋", stroke=i, **cap))
                continue
        if reason == "中线共走":
            joint = cross_once(g["medians"], i, evidence[0])
            if joint:
                resolved.append(dict(kind="中线横向单次相交", strokes=[i, evidence[0]], **joint))
                continue
            alert = dict(kind=reason, strokes=[i, evidence[0]])
            if proof := roof(alert):
                record(alert, proof)
                continue
        if (
            reason == "笔轴与笔类冲突"
            and code[i - 1] == "2"
            and shot["ref_count"] == len(code)
            and len(shot["pairs"]) == len(code)
        ):
            turning = vertical_hook(g["medians"][i - 1], shot["pairs"][i - 1])
            if turning:
                resolved.append(turning)
                continue
        if reason == "规范笔位" and k in marks and discrepancy == []:
            resolved.append(dict(kind="规范印刷层对照", stroke=i, page=page, original=evidence))
            continue
        if (
            reason == "笔轴与笔类冲突"
            and external
            and code[i - 1] == "1"
            and len(shot.get("pairs", ())) == len(code)
            and shot["ref_count"] == len(code)
        ):
            if key:
                ref = normalized or encoding(kage_data()[0][k])[1]
            else:
                ref = reference()[1][k][2]
            ink = None
            if k in marks and discrepancy == []:
                mask = page_masks(page)[k]["masks"][i - 1]
                ink = printed_axis(mask, g["medians"][i - 1])
            proof = rising(
                code[i - 1], g["medians"][i - 1], ref[i - 1], shot["pairs"][i - 1], i, ink
            )
            if not proof and extra and teaching and len(teaching) == len(code):
                original_pair = quad["measurement"]["pairs"][i - 1]
                if (
                    original_pair.get("ref") == i
                    and original_pair.get("cos", 0) > 0.55
                    and original_pair["forward"] < original_pair["reverse"]
                ):
                    proof = steep_support(g["medians"][i - 1], teaching[i - 1], extra[i - 1], i)
                    if proof:
                        proof.update(glyph=kg["glyph"], alignment=alignment)
            if proof:
                resolved.append(proof)
                continue
        flag(reason, [i] if i else [], detail=evidence)
    return result
