"""Search complementary whole-glyph projections without mixing incompatible drafts."""

import shapely as sh
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

from songti.cut.assignment_quality import (
    audit_axes,
    region_draft,
    review_rank,
)
from songti.cut.joins import seam_review
from songti.cut.joins.ownership import inspect as ownership_checks
from songti.cut.layout import check_junctions
from songti.cut.library import active_library
from songti.cut.mesh import attempt, failures, group_checks, refine
from songti.cut.projection import ProjectionMode as Mode
from songti.cut.recut import recut
from songti.cut.retrieval.transfer import (
    lookup,
    seq,
)


def final_recovery(k, result, changes, gate, *, peers=None):
    """Retry failed drafts and keep verified crossings for review only."""
    from songti.cut.regions import region_retry

    if gate["passed"]:
        return result, changes, gate
    candidate = dict(gate, checks=[dict(row) for row in gate["checks"]])
    log = list(changes)
    try:
        alt, rows = region_retry.recover(
            k,
            result,
            log,
            candidate,
            active_library().outline,
            group_checks,
            ownership_checks,
            peers=peers,
        )
        if failures(rows):
            # Start again from the selected cut. A partial local fix must
            # not erase the topology needed for a joint reassignment.
            log = list(changes)
            candidate["checks"] = [dict(row) for row in gate["checks"]]
            alt, rows = region_retry.recover(
                k,
                result,
                log,
                candidate,
                active_library().outline,
                group_checks,
                ownership_checks,
                joint=True,
                peers=peers,
            )
        audit_axes(rows, alt[0], alt[1])
        if (
            not all(map(region_retry.solid, alt[0]))
            or unary_union(alt[0]).symmetric_difference(result[-1]).area > 0.001
        ):
            return result, changes, gate
    except sh.errors.GEOSException:
        return result, changes, gate
    if failures(rows):
        from songti.cut.regions.partition_search import verified_crossing

        if not verified_crossing(log[len(changes) :], gate["checks"], rows):
            return result, changes, gate
        candidate.update(checks=rows, passed=False, partial_crossing=True)
        return alt, log, candidate
    candidate.update(checks=rows, passed=True, local_recovery=True)
    return alt, log, candidate


def bridge_retry(k, gate):
    """Retry ambiguous junctions after normal placements and local repairs fail."""
    token = lookup.set("order")
    seen = set()
    try:
        settings = (
            (Mode.STANDARD, 155, False, 31),
            (Mode.STANDARD, 106, True, 31),
            (Mode.STANDARD, 195, False, 31),
            (Mode.EXPAND, 155, False, 31),
            (Mode.COMPONENTS, 155, False, 31),
            (Mode.MASS, 155, False, 31),
            (Mode.STANDARD, 155, False, 17),
            (Mode.STANDARD, 155, False, 49),
            (Mode.GUIDES, 145, True, 17),
            (Mode.SHARED_MASS, 106, True, 31),
        )
        for mode, reach, native_only, window, directed in (
            *((*setting, False) for setting in settings),
            *(
                (mode, 155, False, 31, True)
                for mode in (Mode.STANDARD, Mode.EXPAND, Mode.COMPONENTS)
            ),
        ):
            try:
                result, changes = refine(
                    k,
                    attempt(
                        k,
                        mode,
                        reach=reach,
                        native_only=native_only,
                        window=window,
                        directed=directed,
                    ),
                )
                key = tuple(g.wkb for g in result[0])
                if key in seen:
                    continue
                seen.add(key)
                rows = group_checks(k, result)
                if len(failures(rows)) > 5:
                    continue
                trial = dict(
                    gate,
                    checks=rows,
                    retrieval="order",
                    projection=mode,
                    bridge_reach=reach,
                    native_only=native_only,
                    flow_window=window,
                    directed=directed,
                )
                recovered = final_recovery(k, result, changes, trial, peers=active_library().banks)
                if recovered[2]["passed"]:
                    return recovered
            except (ValueError, sh.errors.GEOSException):
                continue
    finally:
        lookup.reset(token)


def projection_retry(k, gate, retries):
    """Test alternate order placements rejected by donor IoU before local recuts."""
    token = lookup.set("order")
    seen = set()
    names = [x[0] for x in seq(k)]
    try:
        for mode in (
            Mode.STANDARD,
            Mode.EXPAND,
            Mode.BROAD,
            Mode.COMPONENTS,
            Mode.PARTITION,
            Mode.SUBSPANS,
            Mode.GUIDES,
            Mode.INSET_GUIDES,
            Mode.MASS,
        ):
            try:
                result, changes = refine(k, attempt(k, mode))
                parts = result[0]
                key = tuple(g.wkb for g in parts)
                if key in seen:
                    continue
                seen.add(key)
                rows = group_checks(k, result)
                seam_review.audit(rows, seam_review.contact_risks(parts))
                seam_review.audit(rows, ownership_checks(names, parts)[1])
                if len(failures(rows)) > (4 if mode.uses_guides else 3):
                    continue
                trial = dict(
                    gate,
                    checks=rows,
                    retrieval="order",
                    projection=mode,
                )
                alt, log, proof = final_recovery(
                    k, result, changes, trial, peers=active_library().banks
                )
                if proof["passed"]:
                    return alt, log, proof
                retries.append((result, changes, trial))
            except (ValueError, sh.errors.GEOSException):
                continue
    finally:
        lookup.reset(token)


def face_retry(k, retries):
    from songti.cut.regions.face_search import seek

    seen = set()
    for original, changes, gate in retries:
        key = tuple(p.wkb for p in original[0])
        if key in seen:
            continue
        seen.add(key)
        try:
            for parts in reversed(list(seek(k, original, gate["checks"], active_library().banks))):
                trial = (parts, *original[1:])
                rows = group_checks(k, trial, joint=True)
                if len(failures(rows)) > 4:
                    continue
                slots = [
                    i
                    for i, (a, b) in enumerate(zip(original[0], parts), 1)
                    if a.symmetric_difference(b).area > 0.001
                ]
                log = changes + [dict(kind="ownership", rule="相邻墨区联合分配", strokes=slots)]
                proof = dict(gate, checks=rows)
                recovered = final_recovery(k, trial, log, proof, peers=active_library().banks)
                if recovered[2]["passed"]:
                    return recovered
        except (ValueError, sh.errors.GEOSException):
            continue


def overlap_retry(k, retries):
    from songti.cut.regions.partition_search import coincident

    for original, changes, gate in retries:
        if len(failures(gate["checks"])) > 5:
            continue
        try:
            for parts, i, j in coincident(
                original[0], gate["checks"], active_library().structures[k]
            ):
                trial = (parts, *original[1:])
                rows = group_checks(k, trial, joint=True)
                if len(failures(rows)) > 3 or (rows[i]["reason"] and rows[j]["reason"]):
                    continue
                log = changes + [
                    dict(kind="ownership", rule="重叠墨区分离", strokes=[i + 1, j + 1])
                ]
                proof = dict(gate, checks=rows)
                recovered = final_recovery(k, trial, log, proof, peers=active_library().banks)
                if recovered[2]["passed"]:
                    return recovered
        except (ValueError, sh.errors.GEOSException):
            continue


# Budget for local region edits. A merged proposal must meet exactly the
# same search limit as a direct one. This never determines acceptance.
LOCAL_REPAIR_LIMIT = 9


def search_regions(k, gate, *, keep_draft=False):
    """Retry order projections together, retaining partial improvements as proposals."""
    from shapely.errors import GEOSException

    from songti.cut.joins.joint_seam import solid
    from songti.cut.regions import region_retry
    from songti.cut.regions.draft_regions import merge

    def check(result, log, *, islands=True):
        rows = group_checks(k, result, joint=True)
        draft = dict(gate, checks=rows, retrieval="order", passed=False)
        if len(failures(rows)) > LOCAL_REPAIR_LIMIT:
            return (result, log, draft) if keep_draft else None
        alt, checks = region_retry.recover(
            k,
            result,
            log,
            draft,
            active_library().outline,
            group_checks,
            ownership_checks,
            joint=True,
            peers=active_library().banks,
            allow_islands=islands,
        )
        audit_axes(checks, alt[0], alt[1])
        if unary_union(alt[0]).symmetric_difference(result[-1]).area > 0.001:
            return
        ok = not failures(checks) and all(map(solid, alt[0]))
        return alt, log, dict(draft, checks=checks, passed=ok, local_recovery=True)

    pool = []
    seen = set()
    # Vary the flow window only on the last order-only search. Small
    # windows keep neighbouring edges separate, larger ones follow long rails.
    projections = [
        (m, 31)
        for m in (
            Mode.STANDARD,
            Mode.EXPAND,
            Mode.BROAD,
            Mode.COMPONENTS,
            Mode.SUBSPANS,
            Mode.GUIDES,
            Mode.INSET_GUIDES,
            Mode.MASS,
            Mode.SHARED_MASS,
        )
    ]
    projections.extend(
        [
            (Mode.MASS, 17),
            (Mode.STANDARD, 17),
            (Mode.BROAD, 47),
            (Mode.INSET_GUIDES, 47),
            (Mode.STANDARD, 63),
            (Mode.MASS, 47),
            (Mode.EXPAND, 17),
            (Mode.SHARED_MASS, 63),
            (Mode.EXPAND, 47),
        ]
    )
    for mode, window in projections:
        try:
            r, trial_log = refine(k, attempt(k, mode, window=window))
            key = tuple(p.wkb for p in r[0])
            if key in seen:
                continue
            seen.add(key)
            rows = group_checks(k, r, joint=True)
            pool.append((r, trial_log, {"checks": rows}))
        except (ValueError, GEOSException):
            continue
    partial = []
    additional = []
    for r, trial_log, g in sorted(pool, key=lambda t: len(failures(t[2]["checks"]))):
        if len(failures(g["checks"])) > LOCAL_REPAIR_LIMIT:
            break
        try:
            trial = check(r, list(trial_log))
            if trial and trial[-1]["passed"]:
                return trial
            if trial:
                partial.append(trial)
                if any(item.get("rule") == "分离墨区按笔形重排" for item in trial[1]):
                    other = check(r, list(trial_log), islands=False)
                    if other and other[-1]["passed"]:
                        return other
                    if keep_draft and other:
                        additional.append(other)
        except (ValueError, GEOSException):
            continue
    partial.sort(key=lambda t: len(failures(t[2]["checks"])))
    for r, trial_log in merge(partial[:3] + pool):
        try:
            trial = check(r, trial_log)
            if trial and trial[-1]["passed"]:
                return trial
            if keep_draft and trial:
                additional.append(trial)
        except (ValueError, GEOSException):
            continue
    if keep_draft:
        return region_draft([*partial, *additional, *pool])


def spatial_recovery(k, drafts):
    """Try native row anchors and connected subdivisions only on failed drafts."""
    from songti.cut.joins.joint_seam import solid
    from songti.cut.retrieval.missing_faces import fill_missing
    from songti.cut.retrieval.spatial_retry import placements

    names = [s[0] for s in seq(k)]
    seen, plans = set(), set()
    token = lookup.set("order")
    try:
        for original, changes, source in sorted(list(drafts), key=review_rank):
            broken = {i for i, p in enumerate(original[0]) if not solid(p)}
            if not broken:
                continue
            options = placements(k, original[3], original[-1], broken)
            for plan in [None, *options]:
                try:
                    if plan is None:
                        result, log = original, changes
                    else:
                        key = tuple(
                            (m["char"], m["source"], tuple(m["slots"]), str(m["bounds"]))
                            for m in plan
                        )
                        if key in plans or len(plans) >= 8:
                            continue
                        plans.add(key)
                        result = attempt(k, Mode.STANDARD, dict(matches=plan, slot=-1))
                        # The parent score belongs to the unsplit group. Record
                        # the actual projected fit for each new source block.
                        for match in result[3]:
                            ids = [j - 1 for j in match["slots"]]
                            prior = unary_union([result[1][i] for i in ids])
                            match["score"] = round(
                                prior.difference(result[-1]).area / max(prior.area, 1), 4
                            )
                            match["alignment"] = "native-rows"
                        log = [
                            dict(
                                kind="layout",
                                rule="按原字横段重新定位",
                                strokes=sorted(i + 1 for i in broken),
                            )
                        ]
                    candidates = [] if any(p.is_empty for p in result[0]) else [result]
                    candidates.extend(fill_missing(result))
                    for candidate in candidates:
                        parts = candidate[0]
                        key = tuple(p.wkb for p in parts)
                        if key in seen or any(p.is_empty for p in parts):
                            continue
                        seen.add(key)
                        trial, repairs = refine(k, (list(parts), *candidate[1:]))
                        parts = trial[0]
                        if (
                            not all(map(solid, parts))
                            or unary_union(parts).symmetric_difference(trial[-1]).area > 0.001
                        ):
                            continue
                        rows = group_checks(k, trial, joint=True)
                        seam_review.audit(rows, seam_review.contact_risks(parts))
                        seam_review.audit(rows, ownership_checks(names, parts)[1])
                        proof = dict(
                            checks=rows,
                            passed=False,
                            retrieval="order",
                            spatial_retry=True,
                            initial=sorted(failures(rows)),
                            trials=[],
                        )
                        extra = []
                        if candidate is not result:
                            slots = [
                                i
                                for i, (a, b) in enumerate(zip(result[0], parts), 1)
                                if a.symmetric_difference(b).area > 0.001
                            ]
                            extra.append(
                                dict(
                                    kind="ownership",
                                    rule="异常笔画与相邻墨区联合重分",
                                    strokes=slots,
                                )
                            )
                        revised = (trial, log + extra + repairs, proof)
                        if len(failures(rows)) <= 4:
                            revised = final_recovery(k, *revised, peers=active_library().banks)
                        if revised[2]["passed"]:
                            final = revised[0][0]
                            if (
                                not any(seam_review.contact_risks(final))
                                and not ownership_checks(names, final)[1]
                            ):
                                return revised
                        elif len(failures(revised[2]["checks"])) < len(failures(source["checks"])):
                            drafts.append(revised)
                except (ValueError, sh.errors.GEOSException):
                    continue
    finally:
        lookup.reset(token)


def anchored_retry(k, ink, failed=None):
    """Retry a failed stacked layout, keeping the two ink budgets separate."""
    from songti.cut.retrieval import transfer
    from songti.cut.retrieval.components import direct_slot
    from songti.cut.retrieval.rail_search import rail_partition
    from songti.cut.retrieval.strict_ids import Operand

    model = active_library().catalog["models"][k]["glyph"]
    if model.get("operator") != "⿱" or model.get("order") or not active_library().outline:
        return
    ids = [i for i, a in enumerate(active_library().structures[k]) if a["path"][0] == f"{k}[0]"]
    if (
        not ids
        or len(ids) == len(seq(k))
        or (failed is not None and not any(i + 1 in failed for i in ids))
    ):
        return
    key = tuple(seq(k)[i] for i in ids)
    names = [s[0] for s in key]
    if "横" not in names or not set(names).intersection({"点", "撇"}):
        return
    native = rail_partition(ink, names)
    if not native:
        return
    component = model["operandList"][0]
    direct = [
        (c, i)
        for c, i in transfer.eligible(active_library().sources.get(key, ()), k, ids)
        if not active_library().catalog["models"][c]["glyph"].get("order")
        and direct_slot(
            active_library().catalog["models"], c, i, "⿱", 0, component, len(ids), len(seq(c))
        )
    ]
    if not direct:
        return
    vectors, _ = active_library().outline.classify(key, native)
    exact = [
        (c, i)
        for c, i in direct
        if active_library().outline.vectors[c][i : i + len(ids)] == vectors
    ]
    # A donor provides guides only. If a native contact changes the class,
    # do not substitute the donor's classification or mark the retry as P0.
    op = Operand(ids, unary_union(native), exact or direct, vectors, native=native)
    token = lookup.set("order")
    active = transfer.strict_operands.set([op])
    try:
        result = attempt(k, Mode.STANDARD, anchored=op)
        result, changes = refine(k, result)
        result, changes, gate = recut(k, result, changes)
        names = [s[0] for s in seq(k)]
        result, changes, gate = check_junctions(k, names, result, changes, gate)
        final = result[0]
        if (
            any(
                final[i].symmetric_difference(p).area > 0.001
                for i, p in zip(ids, native, strict=True)
            )
            or unary_union([p for i, p in enumerate(final) if i not in ids])
            .symmetric_difference(ink.difference(op.region))
            .area
            > 0.001
        ):
            return
        gate["retrieval"] = "anchored"
        gate["anchored_slots"] = [i + 1 for i in ids]
        changes.insert(
            0,
            {
                "kind": "layout",
                "rule": "原字横缘定位与部件接缝分区",
                "strokes": gate["anchored_slots"],
            },
        )
        return result, changes, gate
    finally:
        transfer.strict_operands.reset(active)
        lookup.reset(token)


def fit_shoulders(k, result, changes, gate):
    """Replace a single slanted terminal chord only after checking both new slots."""
    names = [s[0] for s in seq(k)]
    if "竖折折钩" not in names:
        return result, changes, gate
    final, shapes, guides, matches, edges, faces, ink = result
    joints = {}
    for j, name in enumerate(names):
        if name != "竖折折钩":
            continue
        for i, upper in enumerate(names):
            if upper != "横折":
                continue
            fitted = seam_review.shoulder_partition(final[i], final[j], ink)
            if not fitted:
                continue
            a, b, (left, joint, right) = fitted
            parts = list(final)
            parts[i], parts[j] = a, b
            trial = parts, shapes, guides, matches, edges, faces, ink
            try:
                checks = group_checks(k, trial)
            except (ValueError, sh.errors.GEOSException):
                continue
            if any(checks[n]["reason"] for n in (i, j)):
                continue
            # Preserve prior checks on untouched strokes. The only area that
            # changes owner is the triangle, so recheck its neighbours too.
            patch = Polygon([left, joint, right])
            for n, part in enumerate(parts):
                if n not in (i, j) and part.disjoint(patch):
                    checks[n] = gate["checks"][n]
            if failures(checks) - failures(gate["checks"]):
                continue
            pair = tuple(sorted((i + 1, j + 1)))
            if any(
                not set(pair).isdisjoint(r["strokes"]) for r in ownership_checks(names, parts)[1]
            ):
                continue
            # A remote defect still blocks its own strokes. Check all contacts
            # involving either edited outline, including those with third parties.
            trial_joints = {**joints, pair: LineString([left, joint, right])}
            if any(
                r["rule"] != "共用切分桥折返" or tuple(r["strokes"]) not in trial_joints
                for r in seam_review.contact_risks(parts)
                if not set(pair).isdisjoint(r["strokes"])
            ):
                continue
            if not all(
                parts[u - 1].intersection(parts[v - 1]).equals(line)
                for (u, v), line in trial_joints.items()
            ):
                continue
            joints = trial_joints
            edges = edges.copy()
            edges.pop((left, right), None)
            edges[left, joint] = edges[joint, right] = "fold-shoulder"
            final = parts
            gate = dict(gate, checks=checks)
            changes = [
                *changes,
                {
                    "kind": "ownership",
                    "rule": "横缘与折肩延长线相交",
                    "strokes": [i + 1, j + 1],
                },
            ]
            break
    return (final, shapes, guides, matches, edges, faces, ink), changes, gate
