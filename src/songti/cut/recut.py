"""Repartition weak seams and restore contact topology."""

import shapely as sh
from shapely.ops import unary_union

from songti.cut.assignment_retry import correct_assignment
from songti.cut.features import segment_checks
from songti.cut.features.pie_rules import falling_candidates
from songti.cut.features.shape_guard import inspect_shapes
from songti.cut.features.stroke_summary import visible
from songti.cut.features.subclass_match import retry_order
from songti.cut.features.width_transition import band
from songti.cut.joins import covered_spurs, seam_review
from songti.cut.joins.contact_recut import proposals, terminal_contacts
from songti.cut.joins.joint_seam import candidates as joint_candidates
from songti.cut.joins.joint_seam import frame_bridge
from songti.cut.joins.ownership import inspect as ownership_checks
from songti.cut.library import active_library
from songti.cut.mesh import attempt, failures, group_checks, outline_path, refine
from songti.cut.projection import ProjectionMode as Mode
from songti.cut.retrieval.transfer import (
    alternatives,
    seq,
)


def trim_covered_spurs(k, result, checks):
    """Recheck every stroke; accept only a strict reduction of failed slots."""
    log = []
    for i, row in enumerate(checks):
        if row["reason"] != "覆盖接缝毛刺":
            continue
        parts = result[0]
        vec = row["features"]
        flags = tuple(x == "有" for x in vec[3:])
        body, _ = visible(parts[i], result[2][i], flags, vec[0])
        for fixed, j in covered_spurs.repairs(parts[i], body, parts):
            proposal = list(parts)
            proposal[i] = fixed
            if unary_union(proposal).symmetric_difference(unary_union(parts)).area > 0.001:
                continue
            alt = (proposal, *result[1:])
            after = group_checks(k, alt)
            if after[i]["reason"] or not failures(after) < failures(checks):
                continue
            if ownership_checks([s[0] for s in seq(k)], proposal)[1]:
                continue
            result, checks = alt, after
            log.append(
                dict(
                    kind="ownership",
                    rule="覆盖接缝毛刺",
                    strokes=[i + 1, j + 1],
                    area=round(parts[i].area - fixed.area, 3),
                )
            )
            break
    return result, checks, log


def repair_seam_slivers(k, names, result, checks, changes):
    # A backtracking seam can occur in the middle of an exposed edge too.
    for slot in sorted(failures(checks)):
        i = slot - 1
        if checks[i]["reason"] not in (
            "右缘转角异常",
            "局部差异",
            "笔段或覆盖区无法可靠定位",
            "笔身局部宽度突变",
        ):
            continue
        parts = result[0]
        for fixed, joined, h in covered_spurs.seam_slivers(parts, i):
            proposal = list(parts)
            proposal[i], proposal[h] = fixed, joined
            proposal, shared = ownership_checks(names, proposal, apply=True)
            if any(
                set(log["strokes"]) != {slot, h + 1} or log["rule"] != "贯穿两笔共享完整交叉区"
                for log in shared
            ):
                continue
            if unary_union(proposal).symmetric_difference(unary_union(parts)).area > 0.001:
                continue
            alt = (proposal, *result[1:])
            after = group_checks(k, alt)
            if after[i]["reason"] or not failures(after) < failures(checks):
                continue
            if after[h]["reason"] and (
                after[h]["reason"] != checks[h]["reason"]
                or after[h].get("local", 0) > checks[h].get("local", 0)
            ):
                continue
            if ownership_checks(names, proposal)[1]:
                continue
            result, checks = alt, after
            changes.extend(dict(kind="ownership", **entry) for entry in shared)
            changes.append(
                dict(
                    kind="ownership",
                    rule="接缝细刺归还邻笔",
                    strokes=[slot, h + 1],
                    area=round(parts[i].area - fixed.area, 3),
                )
            )
            break
    return result, checks


def retry_covered_seam(k, names, result, changes, checks):
    """Use an independent component fit to propose a local seam, not a new glyph."""
    targets = {
        r["stroke"] for r in checks if r.get("location_error") == "cannot isolate covered end"
    }
    if not targets or len(result[3]) != 1:
        return result, checks
    try:
        alt, _ = refine(k, attempt(k, Mode.COMPONENTS))
        if len(alt[3]) < 2:
            return result, checks
        for source in alt[3]:
            slots = set(source["slots"])
            if not slots & targets:
                continue
            ids = [i - 1 for i in sorted(slots)]
            old, new = [[r[0][i] for i in ids] for r in (result, alt)]
            if any(p.geom_type != "Polygon" or not p.is_valid or p.is_empty for p in old + new):
                continue
            # Only move small amounts of ink between strokes of one component.
            if unary_union(old).symmetric_difference(unary_union(new)).area > 0.01 or any(
                a.symmetric_difference(b).area > 0.05 * a.area for a, b in zip(old, new)
            ):
                continue
            parts = list(result[0])
            for i in ids:
                parts[i] = alt[0][i]
            if ownership_checks(names, parts)[1]:
                continue
            proposal = (parts, *result[1:])
            after = group_checks(k, proposal)
            if failures(after) & slots or not failures(after) < failures(checks):
                continue
            changes.append(
                dict(
                    kind="ownership",
                    rule="部件接缝重定位",
                    strokes=sorted(slots),
                    seam_source=source,
                )
            )
            result, checks = proposal, after
    except (ValueError, sh.errors.GEOSException):
        pass
    return result, checks


def repair_joint(k, names, result, checks, changes):
    """Only adopt moves that resolve both strokes and preserve other checks."""
    seen = set()
    for slot in sorted(failures(checks)):
        i = slot - 1
        reason = checks[i]["reason"]
        frame = reason == "框部接缝侵入竖头"
        if not frame and reason not in (
            "左缘转角异常",
            "右缘转角异常",
            "尾部两侧外伸异常",
            "局部差异",
            "笔身局部宽度突变",
        ):
            continue
        best = None
        for j, other in enumerate(names):
            if frame:
                if j != i + 1:
                    continue
            elif i == j or "撇" not in (names[i], other):
                continue
            pair = tuple(sorted((i, j)))
            if pair in seen:
                continue
            seen.add(pair)
            parts = result[0]
            a, b = parts[i], parts[j]
            bridge = frame_bridge(a, b) if frame else None
            for left, right, line in joint_candidates(a, b, bridge):
                # Preserve the exact intersection with any third stroke.
                moved = a.symmetric_difference(left).union(b.symmetric_difference(right))
                if any(
                    moved.intersection(p).area > 0.001
                    for n, p in enumerate(parts)
                    if n not in pair and p.is_valid
                ):
                    continue
                proposal = list(parts)
                proposal[i], proposal[j] = left, right
                alt = (proposal, *result[1:])
                after = group_checks(k, alt)
                if failures(after) & {slot, j + 1} or not failures(after) < failures(checks):
                    continue
                if ownership_checks(names, proposal)[1]:
                    continue
                # Both models passed. Prefer the narrow contact between the
                # two caps over a long cut across the lower stroke's serif.
                rank = (
                    len(failures(after)),
                    line.length,
                    sum(after[t].get("local", 0) for t in pair),
                    left.symmetric_difference(a).area + right.symmetric_difference(b).area,
                )
                if best is None or rank < best[0]:
                    change = dict(
                        kind="ownership",
                        rule="框部竖头接缝" if frame else "相邻笔画联合切分",
                        strokes=[n + 1 for n in pair],
                        seam=list(line.coords),
                    )
                    best = rank, alt, after, change
        if best:
            _, result, checks, change = best
            changes.append(change)
    return result, checks


def repair_contacts(k, names, result, checks, changes):
    for generate, rule in ((proposals, "接缝与贯穿横画复位"), (terminal_contacts, "端部接触复位")):
        # Restart after each accepted change, so the next proposal uses
        # current geometry. A terminal cut must not be applied twice.
        changed = set()
        while failures(checks):
            failed = {n - 1 for n in failures(checks)}
            for ids, replacements in generate(names, result[0], failed, band):
                if changed.intersection(ids):
                    continue
                old = [result[0][i] for i in ids]
                if unary_union(old).symmetric_difference(unary_union(replacements)).area > 0.001:
                    continue
                parts = list(result[0])
                for i, p in zip(ids, replacements):
                    parts[i] = p
                # Reconnecting two strokes can expose a third stroke's
                # spur. Verify the newly visible shared edge before scoring.
                transfers = []
                for j in range(len(parts)):
                    spike = covered_spurs.shared_spike(parts, j)
                    if not spike:
                        continue
                    fixed, joined, h = spike
                    if j not in ids and h not in ids:
                        continue
                    parts[j], parts[h] = fixed, joined
                    transfers.append(
                        dict(
                            kind="ownership", rule="接缝尖刺沿双侧笔缘复位", strokes=[j + 1, h + 1]
                        )
                    )
                if (
                    transfers
                    and unary_union(parts).symmetric_difference(unary_union(result[0])).area > 0.001
                ):
                    continue
                alt = (parts, *result[1:])
                rows = group_checks(k, alt)
                # A missing class or a global mismatch may outlive a
                # geometrically proven terminal fix. Keep the review flag.
                if generate is terminal_contacts:
                    if any(
                        r["reason"] and r["reason"] != c["reason"] for r, c in zip(rows, checks)
                    ):
                        continue
                elif not failures(rows) < failures(checks):
                    continue
                if ownership_checks(names, parts)[1]:
                    continue
                result, checks = alt, rows
                changed.update(ids)
                changes.append(dict(kind="ownership", rule=rule, strokes=[i + 1 for i in ids]))
                changes.extend(transfers)
                break
            else:
                break
    return result, checks


def reconnect(k, names, result, rows, changes, *, final_review=False):
    """Try one local seam repair. A retry must pass without a soft waiver."""
    alt, fixes = seam_review.straighten(result, rows)
    if not fixes:
        return result, rows
    adjusted, repairs = ownership_checks(names, alt[0], apply=True)
    if ownership_checks(names, adjusted)[1]:
        return result, rows
    if unary_union(result[0]).symmetric_difference(unary_union(adjusted)).area > 0.01:
        return result, rows
    alt = (adjusted, *alt[1:])
    checks = group_checks(k, alt)
    if final_review:
        seam_review.review(k, active_library().catalog, alt, checks)
    seam_review.audit(checks, seam_review.contact_risks(adjusted))
    if not failures(checks) < failures(rows):
        return result, rows
    changes.extend(fixes)
    changes.extend(repairs)
    return alt, checks


def repair_terminal_overlap(k, names, result, checks, changes):
    for slot in sorted(failures(checks)):
        i = slot - 1
        contact = checks[i].get("geometry", {}).get("contact", {})
        if not contact.get("straight_end"):
            continue
        j = contact["neighbor"] - 1
        parts = list(result[0])
        fixed = segment_checks.clipped_terminal(parts[i], parts[j], names[i], names[j])
        if fixed is None:
            continue
        if parts[i].union(parts[j]).symmetric_difference(fixed.union(parts[j])).area > 0.001:
            continue
        parts[i] = fixed
        alt = (parts, *result[1:])
        rows = group_checks(k, alt)
        if not failures(rows) < failures(checks) or slot in failures(rows):
            continue
        if ownership_checks(names, parts)[1] or any(seam_review.contact_risks(parts)):
            continue
        result, checks = alt, rows
        changes.append(dict(kind="ownership", rule="沿直线接缝消除端部重叠", strokes=[slot, j + 1]))
    return result, checks


def recut(k, result, changes, prior=None):
    names = [s[0] for s in seq(k)]
    checks = group_checks(k, result)
    if prior and checks == prior["checks"]:
        return result, changes, prior
    initial = prior["initial"] if prior else sorted(failures(checks))
    before = prior["before"] if prior else [outline_path(g) for g in result[0]] if initial else []
    result, checks = repair_terminal_overlap(k, names, result, checks, changes)
    result, checks = retry_covered_seam(k, names, result, changes, checks)
    result, checks = repair_joint(k, names, result, checks, changes)
    result, checks = repair_seam_slivers(k, names, result, checks, changes)
    # A tiny hole and a spur can occur at different crossings of the same
    # stroke. Test them together, before spending retries on other slots.
    for slot in sorted(failures(checks)):
        i = slot - 1
        if names[i] != "撇" or checks[i]["reason"] not in (
            "左缘转角异常",
            "右缘转角异常",
            "空笔、断裂或孔洞",
        ):
            continue
        parts = result[0]
        for new, log in falling_candidates(parts, names, i):
            proposal = list(parts)
            proposal[i] = new
            if unary_union(proposal).symmetric_difference(unary_union(parts)).area > 0.001:
                continue
            alt = (proposal, *result[1:])
            after = group_checks(k, alt)
            # Closing a shared pinhole can reveal the adjacent cap's spur.
            alt, after, trims = trim_covered_spurs(k, alt, after)
            if slot in failures(after) or not failures(after) < failures(checks):
                continue
            if ownership_checks(names, alt[0])[1]:
                continue
            result, checks = alt, after
            changes.extend(log + trims)
            break
    result, checks, trims = trim_covered_spurs(k, result, checks)
    changes.extend(trims)
    trials = prior["trials"] if prior else []
    attempted = {(t["stroke"], t["candidate_class"]) for t in trials}
    # Multiple failed slots on one component can propose the same donor.
    # Bound search per glyph while giving later slots a chance to repair it.
    budget = min(20, 10 + 2 * max(0, len(initial) - 1))
    while failures(checks) and len(trials) < budget:
        bad = failures(checks)
        adopted = False

        def options(match, slot, checks=checks):
            return alternatives(k, match, slot, checks)

        # The diagonal and inset are a joint repair. A different stem
        # template can restore the diagonal even when the stem now passes.
        retry_slots = set(bad)
        for change in changes:
            if change.get("rule") == "覆盖接缝毛刺归还撇" and bad.intersection(change["strokes"]):
                retry_slots.update(change["strokes"])
        for slot, label, pool in retry_order(retry_slots, result[3], options):
            m = next(m for m in result[3] if slot in m["slots"])
            if len(trials) >= budget:
                break
            if (slot, label) in attempted:
                continue
            attempted.add((slot, label))
            trial = dict(
                stroke=slot,
                previous=m["char"],
                source_class=checks[slot - 1]["source_class"],
                candidate_class=label,
                adopted=False,
            )
            trials.append(trial)
            try:
                raw = attempt(k, Mode.STANDARD, dict(matches=result[3], slot=slot, pool=pool))
                new = next(n for n in raw[3] if slot in n["slots"])
                trial["candidate"] = new["char"]
                alt, repairs = refine(k, raw)
                correct_assignment(
                    k, names, alt, repairs, inspect_shapes(names, alt[0], active_library().banks, k)
                )
                after = group_checks(k, alt)
                alt, after = repair_seam_slivers(k, names, alt, after, repairs)
                if any(r.get("segment_error") for r in after):
                    seam_review.audit(after, seam_review.contact_risks(alt[0]))
                    alt, after = reconnect(k, names, alt, after, repairs)
                remaining = failures(after)
                trial["remaining"] = sorted(remaining)
                if not remaining < bad or slot in remaining:
                    continue
                if unary_union(alt[0]).symmetric_difference(unary_union(result[0])).area > 0.01:
                    trial["reason"] = "墨迹变化"
                    continue

                def risks(candidate):
                    return {
                        (r["rule"], tuple(r["strokes"]))
                        for r in ownership_checks(names, candidate[0])[1]
                    }

                if any(checks[n - 1].get("geometry", {}).get("contact") for n in bad):
                    # A donor change must repair the contact itself. Do not
                    # trade a different passing stroke for a shifted guide.
                    if any(
                        a.symmetric_difference(b).area > 0.01
                        or checks[i]["subclass"] != after[i]["subclass"]
                        for i, (a, b) in enumerate(zip(result[0], alt[0]))
                        if i + 1 not in bad
                    ):
                        trial["reason"] = "接缝重试改变已通过笔画"
                        continue
                    if any(
                        result[0][n - 1].equals(alt[0][n - 1])
                        for n in bad - remaining
                        if checks[n - 1].get("geometry", {}).get("contact")
                    ):
                        trial["reason"] = "接缝轮廓未改变"
                        continue
                if risks(alt) - risks(result):
                    trial["reason"] = "新增归属风险"
                    continue
            except (ValueError, sh.errors.GEOSException) as e:
                trial["reason"] = str(e)
                continue
            trial["adopted"] = True
            result, changes, checks = alt, repairs, after
            adopted = True
            break
        if not adopted:
            break
    if failures(checks) and all(
        p.geom_type == "Polygon" and p.is_valid and not p.is_empty for p in result[0]
    ):
        result, checks = repair_contacts(k, names, result, checks, changes)
    return (
        result,
        changes,
        dict(
            passed=not failures(checks),
            initial=initial,
            before=before,
            trials=trials,
            checks=checks,
        ),
    )
