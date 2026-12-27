"""Recover missing regions and resolve ownership between candidate strokes."""

import numpy as np
import shapely as sh
from shapely.ops import unary_union

from songti.cut.assignment import isolated_swaps
from songti.cut.features.shape_guard import inspect_shapes
from songti.cut.joins.edge_retry import edge_failures
from songti.cut.joins.ownership import inspect as ownership_checks
from songti.cut.library import active_library
from songti.cut.mesh import attempt, failures, group_checks, refine
from songti.cut.projection import ProjectionMode as Mode
from songti.cut.retrieval.transfer import (
    donor,
    fit,
    glyph,
    seq,
)


def resolve_shape(k, names, original, changes, checks):
    # A stronger donor overlap is not evidence of better stroke identity.
    # Compare complete candidates only after all junction repairs.
    before = [r.get("whole", 1) for r in checks]
    best = None
    modes = [Mode.STANDARD, Mode.EXPAND, Mode.BROAD, Mode.COMPONENTS]
    if len(names) > 3 and [s[1] for s in seq(k)[:3]] == ["口"] * 3:
        modes.append(Mode.DETACHED_FRAME)
    for mode in modes:
        try:
            alt, log = refine(k, attempt(k, mode))
            if not all(p.geom_type == "Polygon" and p.is_valid and not p.is_empty for p in alt[0]):
                continue
            fit = min(
                a.intersection(b).area / (a.union(b).area or 1) for a, b in zip(alt[0], alt[1])
            )
            if fit < 0.50:
                continue
            rows = group_checks(k, alt)
            after = [r.get("whole", 1) for r in rows]
            if failures(rows) or any(y > x + 0.10 for x, y in zip(before, after)):
                continue
            gain = sum(before) - sum(after)
            # A localized defect can disappear with very little change to
            # the mean. Require improvement on every failing arc, all checks
            # passing, no new seam risks and no loss in overall fit.
            failed = [(a, b) for a, b in zip(checks, rows) if a.get("reason")]
            local_fix = (
                bool(failed)
                and gain > 0
                and all(
                    a["reason"] == "局部差异"
                    and a["local"] - b.get("local", 1) >= 0.20
                    and b.get("whole", 1) <= a["whole"]
                    for a, b in failed
                )
            )
            if (
                gain < 0.20
                and local_fix
                and (ownership_checks(names, alt[0])[1] or edge_failures(alt[0]))
            ):
                continue
            if (gain < 0.20 and not local_fix) or max(after) > 0.35:
                continue
            if unary_union(alt[0]).symmetric_difference(unary_union(original[0])).area > 0.01:
                continue
            score = gain + 0.2 * fit
            if best is None or score > best[0]:
                alt[3][0]["alignment"] = "shape-retry"
                alt[3][0]["shape_retry"] = dict(mode=mode, before=before, after=after)
                best = score, alt, log
        except (ValueError, sh.errors.GEOSException):
            continue
    return best[1:] if best else (original, changes)


def retry_edges(k, names, original, changes):
    failed = edge_failures(original[0])
    if not failed or any("approval" not in m for m in original[3]):
        return original, changes
    before = group_checks(k, original)
    original_ink = unary_union(original[0])
    trials = 0
    for m in original[3]:
        if not failed.intersection(m["slots"]):
            continue
        slots = {i - 1 for i in m["slots"]}
        for mode in (Mode.BROAD, Mode.STANDARD, Mode.COMPONENTS, Mode.EXPAND):
            if trials >= 12:
                break
            trials += 1
            try:
                retry = original[3], slots, {(m["char"], m["source"] - 1)}
                alt, log = refine(k, attempt(k, mode, retry))
                ps = alt[0]
                if not all(p.geom_type == "Polygon" and p.is_valid and not p.is_empty for p in ps):
                    continue
                if edge_failures(ps) or ownership_checks(names, ps)[1]:
                    continue
                changed = {
                    i
                    for i, (a, b) in enumerate(zip(original[0], ps), 1)
                    if a.symmetric_difference(b).area > 0.01
                }
                if not changed or not changed <= failed:
                    continue
                if original_ink.symmetric_difference(unary_union(ps)).area > 0.01:
                    continue
                after = group_checks(k, alt)
                if failures(after):
                    continue
                if any(b.get("whole", 1) > a.get("whole", 1) + 0.05 for a, b in zip(before, after)):
                    continue
                if any(
                    ps[i - 1].intersection(alt[1][i - 1]).area
                    / (ps[i - 1].union(alt[1][i - 1]).area or 1)
                    < 0.45
                    for i in changed
                ):
                    continue
                alt[3][0]["edge_retry"] = dict(
                    strokes=sorted(failed),
                    changed=sorted(changed),
                    source=m["char"],
                    slots=m["slots"],
                    mode=mode,
                    trials=trials,
                )
                return alt, log
            except (ValueError, sh.errors.GEOSException):
                continue
    original[3][0]["edge_retry"] = dict(strokes=sorted(failed), changed=[], trials=trials)
    return original, changes


def correct_assignment(k, names, result, changes, checks):
    final, _, guides, _, _, _, ink = result
    if ink.geom_type != "MultiPolygon":
        return
    for i, j, refs in isolated_swaps(names, final, ink, checks, active_library().banks, k):
        # A guide from the misplaced block can reverse the new stroke.
        # Project a validated same-name reference onto each corrected outline.
        projected = []
        for idx, r in zip((j, i), refs):
            c, slot = r["donor"], r["slot"] - 1
            line = np.asarray(glyph(c)["medians"][slot])
            if len(line) < 2 or seq(c)[slot][0] != r["name"]:
                break
            bounds = donor(c, slot, 1)[1]
            projected.append(fit(line, bounds, np.array(final[idx].bounds).reshape(2, 2)))
        if len(projected) != 2:
            continue
        final[i], final[j] = final[j], final[i]
        guides[i], guides[j] = projected
        changes.append(
            dict(
                kind="ownership",
                rule="独立笔画归属校正",
                strokes=[i + 1, j + 1],
                before=[checks[t]["distance"] for t in (i, j)],
                after=[r["distance"] for r in refs],
                references=[dict(char=r["donor"], stroke=r["slot"]) for r in refs],
            )
        )


def recover_unassigned(k, names):
    """Retry a missing region without accepting an empty stroke or bypassing QA."""
    options = []
    for mode in (Mode.STANDARD, Mode.EXPAND, Mode.BROAD, Mode.COMPONENTS):
        try:
            alt = attempt(k, mode)
            avoid = set()
            for trial in range(4):
                empty = {i + 1 for i, g in enumerate(alt[0]) if g.is_empty}
                if not empty:
                    alt, log = refine(k, alt)
                    checks = inspect_shapes(names, alt[0], active_library().banks, k)
                    correct_assignment(k, names, alt, log, checks)
                    if any(g.is_empty or not g.is_valid for g in alt[0]):
                        break
                    scores = [
                        a.intersection(b).area / (a.union(b).area or 1)
                        for a, b in zip(alt[0], alt[1])
                    ]
                    alt[3][0]["alignment"] = "unassigned-retry"
                    options.append(
                        (
                            min(scores)
                            + np.mean(scores)
                            - 0.2 * sum(g.geom_type != "Polygon" for g in alt[0]),
                            alt,
                            log,
                        )
                    )
                    break
                match = next(m for m in alt[3] if empty.intersection(m["slots"]))
                avoid.add((match["char"], match["source"] - 1))
                slots = {i - 1 for i in match["slots"]}
                alt = attempt(k, mode, (alt[3], slots, avoid))
        except (ValueError, sh.errors.GEOSException):
            continue
    if not options:
        return None
    return max(options, key=lambda x: x[0])[1:]
