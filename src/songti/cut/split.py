"""Choose a projection and return a draft for median fitting."""

import shapely as sh
from shapely.ops import unary_union

from songti.cut.assignment_quality import (
    has_empty_outline,
    review_rank,
)
from songti.cut.joins import seam_review
from songti.cut.layout import solve
from songti.cut.library import active_library
from songti.cut.mesh import failures, outline_path
from songti.cut.recovery import (
    anchored_retry,
    bridge_retry,
    face_retry,
    final_recovery,
    fit_shoulders,
    overlap_retry,
    projection_retry,
    search_regions,
    spatial_recovery,
)
from songti.cut.retrieval.transfer import (
    lookup,
    spatial_sample,
)


def project(k: str, strategy: str = "fast") -> tuple[dict, dict]:
    """Return a whole drawing and a search trace, without an acceptance decision.

    Fast stops at the first viable layout. Wide tries additional layouts. Deep
    also revisits assignments of faces and bridges when layout search fails.
    """
    from songti.cut.retrieval import transfer
    from songti.cut.retrieval.strict_ids import confirmed, prepare

    if strategy not in {"fast", "wide", "deep"}:
        raise ValueError(f"Unknown projection strategy: {strategy}")
    history = []
    selected = None
    retries = []
    drafts = []
    try:
        operands = prepare(k, transfer)
    except (ValueError, sh.errors.GEOSException) as exc:
        history.append(dict(mode="p0", error=str(exc)))
        operands = []
    modes = (("p0",) if operands else ()) + ("order", "trace", "spatial", "component", "regions")
    sampled = False
    for mode in modes:
        # Save an inspectable draft before expensive alternative layouts. This
        # cannot promote a failure. Deep search can run separately on demand.
        if strategy == "fast" and selected is not None:
            break
        # A misplaced small stroke may be left without ink in every spatial
        # layout. Keep component labels in the search key for one last attempt.
        # A complete draft takes precedence, even if some edges need review.
        if mode == "component" and any(not has_empty_outline(d) for d in drafts):
            continue
        token = lookup.set("order" if mode == "p0" else mode)
        if mode == "spatial":
            tracking = spatial_sample.set("track")
        if mode == "p0":
            active = transfer.strict_operands.set(operands)
        try:
            candidate = solve(k)
        except (ValueError, sh.errors.GEOSException) as exc:
            history.append(dict(mode=mode, error=str(exc)))
            if selected is None and mode == modes[-1]:
                raise
            continue
        finally:
            if mode == "spatial":
                sampled = spatial_sample.get() == "sampled"
                spatial_sample.reset(tracking)
            if mode == "p0":
                transfer.strict_operands.reset(active)
            lookup.reset(token)
        check = candidate[2]
        if mode == "regions" and check["passed"]:
            parts, *_, ink = candidate[0]
            from songti.cut.retrieval.components import detached_layout

            groups = detached_layout(
                k, active_library().structures[k], active_library().catalog["models"], ink
            )
            if any(
                unary_union([parts[i] for i in ids]).symmetric_difference(region).area > 0.001
                for ids, region in groups or [(range(len(parts)), ink)]
            ):
                history.append(dict(mode=mode, error="stroke escaped its region"))
                continue
        history.append(dict(mode=mode, failed=sorted(failures(check["checks"]))))
        if mode == "p0":
            history[-1]["slots"] = [[i + 1 for i in o.ids] for o in operands]
            if not check["passed"]:
                continue
            if not confirmed(operands, candidate[0], check) or seam_review.weak_span(candidate[0]):
                history[-1]["unconfirmed"] = True
                continue
        if not check["passed"]:
            check["retrieval"] = mode
            drafts.append(candidate)
            if mode in ("order", "trace", "spatial"):
                retries.append(candidate)
        if selected is None or check["passed"]:
            selected = candidate
            check["retrieval"] = mode
        if check["passed"]:
            if mode == "component" and seam_review.weak_span(candidate[0]):
                history[-1]["weak_span"] = True
                continue
            break
    if selected is None:
        raise ValueError("No viable projection")
    result, changes, gate = final_recovery(k, *selected)
    if not gate["passed"] and strategy != "fast":
        seen = set()
        for trial in retries:
            key = tuple(p.wkb for p in trial[0][0])
            if key in seen:
                continue
            seen.add(key)
            alt, log, proof = final_recovery(k, *trial, peers=active_library().banks)
            if proof.get("partial_crossing"):
                drafts.append((alt, log, proof))
            if proof["passed"]:
                result, changes, gate = alt, log, proof
                break
    # Retry a failed multi-stroke spatial layout with a complementary sample.
    # Never replace a pass or combine pieces from incompatible projections.
    if (
        sampled
        and strategy != "fast"
        and not gate["passed"]
        and active_library().outline
        and active_library().banks
        and any(t["mode"] == "spatial" and len(t.get("failed", ())) >= 3 for t in history)
    ):
        token = lookup.set("spatial")
        spread = spatial_sample.set("spread")
        trial = None
        try:
            trial = solve(k)
        except (ValueError, sh.errors.GEOSException) as exc:
            history.append(dict(mode="spatial-spread", error=str(exc)))
        else:
            trial[2]["retrieval"] = "spatial"
            history.append(dict(mode="spatial-spread", failed=sorted(failures(trial[2]["checks"]))))
        finally:
            spatial_sample.reset(spread)
            lookup.reset(token)
        if trial is not None:
            alt, log, proof = final_recovery(k, *trial, peers=active_library().banks)
            if proof["passed"]:
                result, changes, gate = alt, log, proof
    if (
        strategy == "deep"
        and not gate["passed"]
        and active_library().outline
        and active_library().banks
    ):
        alternative = (
            spatial_recovery(k, drafts)
            or projection_retry(k, gate, retries)
            or face_retry(k, retries)
            or overlap_retry(k, retries)
            or bridge_retry(k, gate)
        )
        if alternative:
            result, changes, gate = alternative
    if (
        strategy == "deep"
        and not gate["passed"]
        and active_library().outline
        and active_library().banks
    ):
        token = lookup.set("order")
        try:
            alternative = search_regions(k, gate)
            if alternative:
                result, changes, gate = alternative
        finally:
            lookup.reset(token)
    if not gate["passed"] and drafts:
        result, changes, gate = min(drafts, key=review_rank)
    if not gate["passed"] and strategy == "deep":
        from songti.cut.retrieval.rail_search import prefer_anchored

        try:
            anchored = anchored_retry(k, result[6], failures(gate["checks"]))
        except (ValueError, sh.errors.GEOSException) as exc:
            history.append({"mode": "anchored", "error": str(exc)})
        else:
            if anchored:
                proof = anchored[2]
                history.append({"mode": "anchored", "failed": sorted(failures(proof["checks"]))})
                if prefer_anchored((result, changes, gate), anchored):
                    result, changes, gate = anchored
    result, changes, gate = fit_shoulders(k, result, changes, gate)
    final, shapes, guides, matches, edges, faces, ink = result
    outlines = [outline_path(g) for g in final]
    return dict(char=k, strokes=outlines, medians=[g.tolist() for g in guides]), dict(
        projection=gate.get("retrieval"),
        unresolved=sorted(failures(gate["checks"])),
        trials=history,
        changes=[a.get("rule", a.get("kind")) for a in changes],
        donors=[m["char"] for m in matches if m.get("char")],
        faces=len(faces),
    )
