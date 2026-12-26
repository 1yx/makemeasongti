"""Fit a candidate layout, then correct its projected junctions."""

import numpy as np
import shapely as sh
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

from songti.cut.assignment_quality import (
    audit_axes,
)
from songti.cut.assignment_retry import (
    correct_assignment,
    recover_unassigned,
    resolve_shape,
    retry_edges,
)
from songti.cut.features.shape_guard import inspect_shapes
from songti.cut.joins import seam_review
from songti.cut.joins.ownership import inspect as ownership_checks
from songti.cut.library import active_library
from songti.cut.mesh import attempt, failures, group_checks, refine
from songti.cut.projection import ProjectionMode as Mode
from songti.cut.recut import reconnect, recut
from songti.cut.regions.frame import detached_frame
from songti.cut.retrieval.transfer import (
    donor,
    fit,
    glyph,
    lookup,
    seq,
)


def align_region_guides(k, result):
    """Re-fit misplaced guides without altering the cut or validation priors."""
    from songti.cut.retrieval.transfer import choices

    final, _, guides, matches, *_ = result
    for match in matches:
        for slot in match["slots"]:
            i = slot - 1
            part = final[i]
            if part.is_empty or part.geom_type != "Polygon":
                continue
            line = LineString(guides[i])
            if line.intersection(part).length >= 0.75 * line.length:
                continue
            bounds = np.array(part.bounds).reshape(2, 2)
            if seq(k)[i][0] == "平点":
                from songti.cut.regions.native_regions import diagonal_axis

                try:
                    axis = diagonal_axis(part, "平点")
                except ValueError:
                    pass
                else:
                    if LineString(axis).within(part) and axis[0][1] > axis[-1][1]:
                        guides[i] = np.array(axis)
                        match.setdefault("native_guides", []).append(slot)
                        continue
            best = 0.75
            for c, j in choices((seq(k)[i],), k, [i]):
                template = donor(c, j, 1)
                if not template:
                    continue
                src, frame, _ = template
                points = np.asarray(glyph(c)["medians"][j])
                if len(points) < 2:
                    continue
                candidate = fit(points, frame, bounds)
                new = LineString(candidate)
                coverage = new.intersection(part).length / max(new.length, 1)
                if coverage < 0.8:
                    continue
                prior = Polygon(fit(src[0][0][0], frame, bounds))
                if not prior.is_valid:
                    continue
                score = (
                    0.65 * coverage + 0.35 * part.intersection(prior).area / part.union(prior).area
                )
                if score > best:
                    best = score
                    guides[i] = candidate
                    match.setdefault("guide_sources", {})[slot] = [c, j + 1]


def defects(draft):
    from songti.cut.joins.joint_seam import solid

    return (sum(not solid(p) for p in draft[0]), sum(p.is_empty for p in draft[0]))


def joint_placement(k, raw, current):
    """Retry the original donor mapping before accepting a broken segmentation."""
    from songti.cut.joins.joint_seam import solid
    from songti.cut.retrieval.projection_windows import joint_plans, recover_bodies

    best = current
    moved = []
    for plan in joint_plans(k, raw):
        try:
            trial = attempt(k, Mode.STANDARD, dict(matches=plan, slot=-1))
            trial = recover_bodies(trial)
        except (ValueError, sh.errors.GEOSException):
            continue
        if defects(trial) >= defects(best) or any(
            solid(a) and not solid(b) for a, b in zip(current[0], trial[0], strict=True)
        ):
            continue
        if unary_union(trial[0]).symmetric_difference(trial[-1]).area > 0.001:
            continue
        moved = []
        for source, match in zip(raw[3], trial[3], strict=True):
            if not np.array_equal(source["bounds"], match["bounds"]):
                moved.extend(match["slots"])
                match["alignment"] = "joint-layout"
            prior = unary_union([trial[1][j - 1] for j in match["slots"]])
            match["score"] = round(prior.difference(trial[-1]).area / max(prior.area, 1), 4)
        best = trial
        if not defects(best)[0]:
            break
    return best, sorted(moved)


def retry_junctions(k, names, result, checks, changes, prior=()):
    from itertools import islice

    from songti.cut.retrieval.junction_search import folded_edges, horizontal_contacts, junctions

    for search in (folded_edges, horizontal_contacts, junctions):
        failed = failures(checks)
        if not failed:
            break
        risks = list(seam_review.contact_risks(result[0]))
        if search is folded_edges:
            options = search(result[0], risks)
        elif search is horizontal_contacts:
            options = search(result[0], checks)
        else:
            options = search(result[0], result[2], failed, risks, prior)
        for parts, log in islice(options, 8):
            if unary_union(parts).symmetric_difference(unary_union(result[0])).area > 0.001:
                continue
            changed = set(log["strokes"])
            # Do not move any crossing or shared ink with an outside stroke.
            if any(
                (parts[i - 1] ^ result[0][i - 1]).intersection(other).area > 0.001
                for i in changed
                for j, other in enumerate(parts, 1)
                if j not in changed
            ):
                continue
            contacts = list(seam_review.contact_risks(parts))
            if any(changed.intersection(r["strokes"]) for r in contacts):
                continue
            if ownership_checks(names, parts)[1]:
                continue
            trial = (parts, *result[1:])
            rows = group_checks(k, trial)
            seam_review.audit(rows, contacts)
            if not failures(rows) < failed:
                continue
            result, checks = trial, rows
            changes.append(log)
            break
    return result, checks


def solve(k):
    """Return the chosen layout and its generation diagnostics.

    Every stage operates on complete projections. Keep the initial proposals
    so an unclaimed region can be revisited if later adjustments expose a gap.
    """
    result, candidates = _initial(k)
    if _allow_reposition(result):
        result = _fit_counters(k, result, candidates)
    result = _fit_frame(k, result)
    result = _fit_components(k, result)
    if any(p.is_empty for p in result[0]):
        result = _fill_empty_slots(k, result, candidates)
    restored, moved = [], []
    if _allow_reposition(result):
        result, restored, moved = _recover_arms(k, result, candidates)
    return _refine_layout(k, result, restored, moved)


def _coverage(parts, priors):
    """Intersection over union for each stroke in a candidate assignment."""
    return [
        a.intersection(b).area / (a.union(b).area or 1) for a, b in zip(parts, priors, strict=True)
    ]


def _initial(k):
    candidates = []
    modes = (
        (Mode.STANDARD,) if lookup.get() == "regions" else (Mode.STANDARD, Mode.EXPAND, Mode.BROAD)
    )
    for mode in modes:
        try:
            result = attempt(k, mode)
        except (ValueError, sh.errors.GEOSException):
            if lookup.get() == "regions" or (mode == Mode.BROAD and not candidates):
                raise
            continue
        final, shapes, _, matches, *_ = result
        overlaps = _coverage(final, shapes)
        score = (
            np.mean(overlaps)
            + 0.36 * min(overlaps)
            - 0.2 * sum(g.geom_type != "Polygon" or g.is_empty for g in final)
        )
        candidates.append((score, result))
        if min(overlaps) > 0.68 or len(matches) == 1:
            break
    _, result = max(candidates, key=lambda pair: pair[0])
    if lookup.get() == "spatial":
        if defects(result)[0]:
            try:
                nested = attempt(k, Mode.NESTED)
            except (ValueError, sh.errors.GEOSException):
                pass
            else:
                candidates.append((0, nested))
                result = min((result, nested), key=defects)
    return result, candidates


def _allow_reposition(result):
    from songti.cut.retrieval.transfer import strict_operands

    return lookup.get() in ("order", "spatial") and defects(result)[0] and not strict_operands.get()


def _fit_counters(k, result, candidates):
    """An enclosed white region can locate a block when its outer edges touch."""
    from songti.cut.joins.joint_seam import solid
    from songti.cut.retrieval.counters import counter_plan

    for _, raw in candidates:
        try:
            proposal = counter_plan(k, raw)
            if not proposal:
                continue
            plan, ids = proposal
            alt = attempt(k, Mode.STANDARD, dict(matches=plan, slot=-1))
            if defects(alt) >= defects(result) or any(
                solid(a) and not solid(b) for a, b in zip(result[0], alt[0], strict=True)
            ):
                continue
            for match in alt[3]:
                slots = [i - 1 for i in match["slots"]]
                if ids.intersection(slots):
                    match["alignment"] = "native-counters"
                prior = unary_union([alt[1][i] for i in slots])
                match["score"] = round(prior.difference(alt[-1]).area / max(prior.area, 1), 4)
            result = alt
            if not defects(result)[0]:
                break
        except (ValueError, sh.errors.GEOSException):
            continue
    return result


def _fit_frame(k, result):
    if len(result[0]) <= 3 or [item[1] for item in seq(k)[:3]] != ["口"] * 3:
        return result
    if min(_coverage(result[0][:3], result[1][:3])) >= 0.5:
        return result
    try:
        alt = attempt(k, Mode.DETACHED_FRAME)
        detached = detached_frame(alt[6])
        if detached is None:
            return result
        frame, _, rest = detached
        # An exact three-sided reconstruction takes precedence over aspect ratio.
        exact = (
            all(a.equals(b) for a, b in zip(alt[0][:3], frame, strict=True))
            and unary_union(alt[0][3:]).symmetric_difference(rest).area < 0.01
        )
        if all(p.geom_type == "Polygon" and not p.is_empty for p in alt[0]) and (
            exact or min(_coverage(alt[0][:3], alt[1][:3])) > 0.95
        ):
            alt[3][0]["alignment"] = "detached-frame"
            return alt
    except (ValueError, sh.errors.GEOSException):
        pass
    return result


def _fit_components(k, result):
    """Retry poor projections only if every replacement stroke has a strong fit."""
    weakest = min(_coverage(result[0], result[1]))
    if lookup.get() != "regions" and result[6].geom_type == "MultiPolygon" and weakest < 0.68:
        alternative = _strong_alternative(k, Mode.PARTITION, 0.75, "connected-components")
        if alternative:
            return alternative
    if weakest < 0.5:
        return _strong_alternative(k, Mode.COMPONENTS, 0.68, "separate-components") or result
    return result


def _strong_alternative(k, mode, minimum, alignment):
    try:
        alt = attempt(k, mode)
        if all(p.geom_type == "Polygon" and not p.is_empty for p in alt[0]) and (
            min(_coverage(alt[0], alt[1])) > minimum
        ):
            alt[3][0]["alignment"] = alignment
            return alt
    except (ValueError, sh.errors.GEOSException):
        pass
    return None


def _fill_empty_slots(k, result, candidates):
    # A name sequence can span unrelated operands. Try a narrower leading
    # component or proper subspan, keeping all originals for bridge recovery.
    options = [result, *(r for _, r in candidates)]
    try:
        separate = attempt(k, Mode.COMPONENTS)
        options.insert(0, separate)
        if defects(separate)[0] and len(separate[3]) == 1:
            sub = attempt(k, Mode.SUBSPANS)
            sub[3][0]["alignment"] = "subspan"
            options.insert(0, sub)
    except (ValueError, sh.errors.GEOSException):
        pass
    return min(options, key=defects)


def _recover_arms(k, result, candidates):
    from songti.cut.retrieval.projection_windows import recover_bodies

    restored, moved = [], []
    # An uncut neck may depress the original overlap score. Give the
    # competing projections a chance to recover before discarding them.
    initial = result
    for raw in [initial, *(r for _, r in candidates if r is not initial)]:
        try:
            repaired = recover_bodies(raw)
        except (ValueError, sh.errors.GEOSException):
            continue
        if repaired is raw or defects(repaired) >= defects(result):
            continue
        if raw is not initial and defects(repaired)[0]:
            continue
        restored = [
            i
            for i, (a, b) in enumerate(zip(raw[0], repaired[0], strict=True), 1)
            if a.is_empty and not b.is_empty
        ]
        result = repaired
        if not defects(result)[0]:
            break
    if defects(result)[0]:
        try:
            result, moved = joint_placement(k, candidates[0][1], result)
        except (ValueError, sh.errors.GEOSException):
            pass
        if moved:
            restored = []
    return result, restored, moved


def _refine_layout(k, result, restored, moved):
    frames = {
        tuple(m["slots"]): m["bounds"]
        for m in result[3]
        if moved and m.get("alignment") == "joint-layout"
    }
    result, changes = refine(k, result)
    if restored:
        changes.insert(
            0, dict(kind="ownership", rule="按原字接缝补桥并分配主体墨区", strokes=restored)
        )
    names = [s[0] for s in seq(k)]
    if (
        lookup.get() == "regions"
        or active_library().catalog["models"][k]["glyph"].get("operator") == "⿻"
    ):
        align_region_guides(k, result)
    result, changes, gate = recut(k, result, changes)
    if not gate["passed"]:
        result, changes = resolve_shape(k, names, result, changes, gate["checks"])
    result, changes = retry_edges(k, names, result, changes)
    # Individual strokes supply guides only for proposed ownership swaps.
    # Every proposal must still pass the aggregate gate.
    if result[6].geom_type == "MultiPolygon" and failures(group_checks(k, result)):
        correct_assignment(
            k, names, result, changes, inspect_shapes(names, result[0], active_library().banks, k)
        )
    final = result[0]
    if any(g.is_empty for g in final):
        recovered = recover_unassigned(k, names)
        if recovered is None:
            # Keep the missing slot explicit so joint recuts can reconstruct it
            # from the other regions, without duplicating a neighbour.
            rows = group_checks(k, result)
            seam_review.audit(rows, seam_review.contact_risks(final))
            seam_review.audit(rows, ownership_checks(names, final)[1])
            gate.update(
                checks=rows,
                passed=False,
            )
            return result, changes, gate
        result, changes = recovered

    result, changes, gate = recut(k, result, changes, gate)
    result, changes, gate = check_junctions(k, names, result, changes, gate)
    # Recut can replace a donor and its repair log but retain the fitted frame.
    retained = sorted(
        j
        for m in result[3]
        if tuple(m["slots"]) in frames and np.array_equal(frames[tuple(m["slots"])], m["bounds"])
        for j in m["slots"]
    )
    if retained:
        changes.insert(
            0, dict(kind="layout", rule="按原字墨迹和相邻部件联合定位", strokes=retained)
        )
    return result, changes, gate


def check_junctions(k, names, result, changes, gate):
    final, _, guides, _, _, _, ink = result
    if (
        not gate["passed"]
        and not any(r["reason"] == "笔画区域重复" for r in gate["checks"])
        and not ownership_checks(names, final)[1]
    ):
        for row, g, line in zip(gate["checks"], final, guides, strict=True):
            active_library().outline.confirm_corners(
                k, row["name"], row, g, line, ink, [p for p in final if p is not g]
            )
        if failures(gate["checks"]):
            seam_review.review(k, active_library().catalog, result, gate["checks"])
        gate["passed"] = not failures(gate["checks"])

    from songti.cut.retrieval.junction_search import conflict_zones

    risks = list(seam_review.contact_risks(result[0]))
    seam_review.audit(gate["checks"], risks)
    prior_zones = conflict_zones(result[0], risks)
    if failures(gate["checks"]):
        result, gate["checks"] = reconnect(
            k, names, result, gate["checks"], changes, final_review=True
        )
    if failures(gate["checks"]):
        extra = []
        try:
            result, gate["checks"] = retry_junctions(
                k, names, result, gate["checks"], extra, prior_zones
            )
        except (ValueError, sh.errors.GEOSException):
            pass
        else:
            changes.extend(extra)
    seam_review.audit(gate["checks"], ownership_checks(names, result[0])[1])
    audit_axes(gate["checks"], result[0], result[1])
    gate["passed"] = not failures(gate["checks"])
    return result, changes, gate
