"""Last-pass local reassignment, using only the proposed cut and the original ink."""

from itertools import combinations

import numpy as np
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from engine import pie_rules, seam_review
from engine.contact_recut import neck
from engine.joint_seam import solid
from engine.width_transition import band


def seated_pie(row, poly, neighbors):
    # A flat seat can continue down a stem beyond the ordinary cap budget.
    # Measure the exposed tangent after the straight shared portion only.
    if row["reason"] != "右缘转角异常" or row.get("features") != [
        "长撇",
        "无",
        "无",
        "有",
        "无",
    ]:
        return
    left, right, _ = pie_rules.edges(poly)
    a, b = left[0], right[0]
    if abs(a[1] - b[1]) > 0.01 or not 0 < b[0] - a[0] < 70:
        return
    if not pie_rules.shared_edge(a, b, neighbors):
        return
    for j, c in enumerate(right[1:5], 1):
        if abs(c[0] - b[0]) > 0.01 or b[1] - c[1] > 0.5 * pie_rules.arc(left)[-1]:
            break
        if (
            len(right[j:]) >= 4
            and pie_rules.shared_edge(b, c, neighbors)
            and right[j + 1, 0] < c[0]
            and right[j + 1, 1] < c[1]
        ):
            return pie_rules.measure(poly, row["features"], neighbors, seat=j)


def patch_edges(g):
    """A short excursion between two continuations of the same tangent."""
    pts = np.array(g.exterior.coords)[:-1]
    n = len(pts)
    d = np.roll(pts, -1, axis=0) - pts
    u = d / np.maximum(0.0001, np.linalg.norm(d, axis=1)[:, None])
    sharp = np.flatnonzero((u * np.roll(u, 1, axis=0)).sum(1) < 0.94)
    for i in sharp:
        for j in sharp:
            count = (j - i) % n
            if not 2 <= count <= n - 3:
                continue
            chord = pts[j] - pts[i]
            length = np.linalg.norm(chord)
            if not 1 < length < 135 or min(
                chord @ u[i - 1], chord @ u[j]
            ) < 0.965 * length - min(1.0, 0.25 * length):
                continue
            patch = Polygon(pts[(np.arange(count + 1) + i) % n])
            if not patch.is_valid or not 0.1 < patch.area < 0.14 * g.area:
                continue
            fixed = Polygon(pts[(np.arange(n - count + 1) + j) % n])
            if solid(fixed):
                yield fixed, patch


def rail_repairs(parts, names, i):
    a = parts[i]
    # Two opposite runs pin the flat bar. A piece on its other side can
    # belong to a stem terminating at, or continuing through, this bar.
    if names[i] != "横":
        return
    levels = band(a, 0)
    if not levels:
        return
    lo, hi = levels
    if not 15 < hi - lo < 50:
        return
    x, low, X, high = a.bounds
    for upper in (True, False):
        if (high - hi if upper else lo - low) < 1:
            continue
        strip = box(x - 1, hi if upper else low - 1, X + 1, high + 1 if upper else lo)
        for patch in getattr((p := a.intersection(strip)), "geoms", [p]):
            if not solid(patch) or patch.area < 1:
                continue
            l, _b, r, _t = patch.bounds
            if upper and r > X - 1.5 * (hi - lo):
                continue
            if r - l > min(0.45 * (X - x), 180):
                continue
            new = a.difference(patch)
            if not solid(new):
                continue
            for j, q in enumerate(parts):
                if j == i or not solid(q):
                    continue
                if q.buffer(0.001).covers(patch):
                    yield "交叉横缘复位", {i: new}
                if names[j] in ("竖", "竖钩"):
                    xs = band(q, 1)
                    if xs and min(r, xs[1]) - max(l, xs[0]) > 0.7 * (xs[1] - xs[0]):
                        cell = box(xs[0], lo, xs[1], hi)
                        if new.covers(cell) and q.distance(cell) < 0.01:
                            joined = unary_union([patch, q, cell])
                            if solid(joined) and seam_review.through(joined, new):
                                yield "贯穿竖身复位", {i: new, j: joined}
                if patch.boundary.intersection(q.boundary).length > 1:
                    yield "恢复横缘", {i: new, j: q.union(patch)}


def swallowed_stems(parts, bad, names):
    """Two aligned stubs above and below a bar identify a lost crossing.
    Only reclaim a slot whose original ink is already fully represented.
    """
    for i in sorted(bad):
        bar = parts[i]
        if names[i] != "横" or not solid(bar):
            continue
        levels = band(bar, 0)
        if not levels:
            continue
        lo, hi = levels
        x, y, X, Y = bar.bounds
        if min(lo - y, Y - hi) < 35:
            continue
        top = bar.intersection(box(x - 1, hi, X + 1, Y + 1))
        bottom = bar.intersection(box(x - 1, y - 1, X + 1, lo))
        for a in getattr(top, "geoms", [top]):
            if not solid(a):
                continue
            l, _, r, t = a.bounds
            if t - hi < 35 or not 34 < r - l < 145:
                continue
            for b in getattr(bottom, "geoms", [bottom]):
                if not solid(b):
                    continue
                u, s, v, _ = b.bounds
                if lo - s < 35 or not 34 < v - u < 100 or not l <= u < v <= r:
                    continue
                stem = unary_union([a, b, box(u, lo, v, hi)])
                if not solid(stem) or band(stem, 1) != [u, v]:
                    continue
                flat = bar.difference(a.union(b))
                if not solid(flat) or not seam_review.through(flat, stem):
                    continue
                for j in sorted(bad):
                    if names[j] != "竖":
                        continue
                    if any(h != j and parts[j].equals(q) for h, q in enumerate(parts)):
                        yield "重复笔号还原贯穿竖", {i: flat, j: stem}


def paired_crossings(parts, bad):
    # When the ownership seam zigzags across a real crossing both rails
    # can be interrupted. Recover both at once, with no extra outside ink.
    for i, j in combinations(sorted(bad), 2):
        a, b = parts[i], parts[j]
        if not solid(a) or not solid(b) or not a.intersects(b):
            continue
        for x, px in patch_edges(a):
            if x.area <= a.area or px.difference(b).area > 0.001:
                continue
            for y, py in patch_edges(b):
                if (
                    y.area > b.area
                    and py.difference(a).area < 0.001
                    and seam_review.through(x, y)
                ):
                    yield "交叉双缘复位", {i: x, j: y}


def rail_patches(parts, i):
    a = parts[i]
    for fixed, patch in patch_edges(a):
        added = fixed.area > a.area
        yield "交叉接缝对齐", {i: fixed}
        for j, b in enumerate(parts):
            if j == i or not b.intersects(patch) or not solid(b):
                continue
            if added and patch.difference(b).area > 0.001:
                continue
            if not added and not patch.intersects(b):
                continue
            if (
                not seam_review.through(a, b)
                and patch.boundary.intersection(b.boundary).length > 1
            ):
                yield (
                    "沿笔缘归还邻笔",
                    {i: fixed, j: b.difference(patch) if added else b.union(patch)},
                )


def finish_seams(options):
    """An initial neck cut can expose a notch on either rail of the same pair."""
    for rule, change in options:
        yield rule, change
        if len(change) != 2 or not all(map(solid, change.values())):
            continue
        ids = sorted(change)
        pair = [change[j] for j in ids]
        for i in range(2):
            for _, fixed in rail_patches(pair, i):
                if len(fixed) == 2:
                    yield rule + "并对齐共边", {ids[j]: g for j, g in fixed.items()}


def proposals(parts, bad, names):
    yield from swallowed_stems(parts, bad, names)
    yield from paired_crossings(parts, bad)
    for i in sorted(bad):
        a = parts[i]
        if not solid(a):
            continue
        yield from rail_repairs(parts, names, i)
        yield from rail_patches(parts, i)
    for i, j in combinations(range(len(parts)), 2):
        if i not in bad and j not in bad:
            continue
        a, b = parts[i], parts[j]
        if (
            not a.intersects(b)
            or not solid(a)
            or not solid(b)
            or seam_review.through(a, b)
        ):
            continue
        cell = a.intersection(b)
        if 0.01 < cell.area < 0.35 * min(a.area, b.area):
            yield "端部截至邻缘", {i: a.difference(b)}
            yield "端部截至邻缘", {j: b.difference(a)}
        if cell.length < 1:
            continue
        for x, y, line in neck(a, b, 4, 130, 100):
            if (
                x.symmetric_difference(a).area + y.symmetric_difference(b).area
                < 0.55 * min(a.area, b.area)
                and line.distance(cell) < 3
            ):
                yield "凹角间重接", {i: x, j: y}


def local_candidates(parts, bad, names, *, joint=False, extended=False, islands=()):
    from engine.joint_regions import alternatives

    seen = set()
    options = (alternatives if joint else proposals)(parts, bad, names)
    if extended:
        from itertools import chain

        from engine.frame_repair import (
            absorbed,
            abutting_bars,
            crossed_frames,
            crossing_groups,
            displaced_hook,
            displaced_slots,
            displaced_sweep,
            divided_stems,
            dot_contacts,
            double_cross,
            frame_fragments,
            frame_roof,
            hidden_joins,
            isolate_cap,
            lost_return,
            orphan_axes,
            paired_stems,
            parallel_runs,
            rejoin,
            reset_rail,
            restore_sweeps,
            shifted_arms,
            split_neighbors,
            stacked_contacts,
            staggered_bars,
            sweep_above_frame,
        )
        from engine.grid_recut import adjacent_frames, parallel_stems, stacked_frames
        from engine.grid_recut import proposals as grid_proposals
        from engine.partition_search import alternatives as partitions
        from engine.partition_search import (
            broken_axes,
            cap_across_rail,
            crossed_serifs,
            detached_arms,
            interrupted_banks,
            nested_slots,
            restore_bars,
            seated_crossings,
            stacked_bars,
            stacked_folds,
            sweep_over_stem,
            touching_pairs,
        )

        options = chain(
            islands,
            rejoin(parts, bad, names),
            restore_sweeps(parts, bad, names),
            abutting_bars(parts, bad, names),
            parallel_runs(parts, bad, names),
            absorbed(parts, bad, names),
            crossing_groups(parts, bad, names),
            shifted_arms(parts, bad, names),
            split_neighbors(parts, bad, names),
            dot_contacts(parts, bad, names),
            frame_fragments(parts, bad, names),
            crossed_frames(parts, bad, names),
            frame_roof(parts, bad, names),
            orphan_axes(parts, bad, names),
            divided_stems(parts, bad, names),
            hidden_joins(parts, bad, names),
            double_cross(parts, bad, names),
            sweep_above_frame(parts, bad, names),
            displaced_hook(parts, bad, names),
            paired_stems(parts, bad, names),
            stacked_contacts(parts, bad, names),
            staggered_bars(parts, bad, names),
            displaced_slots(parts, bad, names),
            displaced_sweep(parts, bad, names),
            reset_rail(parts, bad, names),
            lost_return(parts, bad, names),
            isolate_cap(parts, bad, names),
            seated_crossings(parts, bad, names),
            restore_bars(parts, bad, names),
            sweep_over_stem(parts, bad, names),
            broken_axes(parts, bad, names),
            interrupted_banks(parts, bad, names),
            stacked_folds(parts, bad, names),
            grid_proposals(parts, bad, names),
            stacked_frames(parts, bad, names),
            adjacent_frames(parts, bad, names),
            parallel_stems(parts, bad, names),
            detached_arms(parts, bad, names),
            cap_across_rail(parts, bad, names),
            crossed_serifs(parts, bad, names),
            nested_slots(parts, bad, names),
            stacked_bars(parts, bad, names),
            finish_seams(options),
            proposals(parts, bad, names),
            partitions(parts, bad, names),
            touching_pairs(parts, bad),
        )
    for rule, change in options:
        ids = sorted(change)
        if not all(solid(change[t]) for t in ids):
            continue
        if not any(
            t in bad and parts[t].symmetric_difference(change[t]).area > 0.01
            for t in ids
        ):
            continue
        key = tuple((t, round(change[t].area, 4)) for t in ids)
        if key in seen:
            continue
        seen.add(key)
        if len(ids) > 2 and (
            unary_union([parts[t] for t in ids])
            .symmetric_difference(unary_union(list(change.values())))
            .area
            > 0.001
        ):
            continue
        if len(ids) == 2:
            before = parts[ids[0]].union(parts[ids[1]])
            after = change[ids[0]].union(change[ids[1]])
            if before.symmetric_difference(after).area > 0.001 and not (
                (joint or rule == "重复笔号还原贯穿竖")
                and unary_union(parts).equals(
                    unary_union([change.get(t, p) for t, p in enumerate(parts)])
                )
            ):
                continue
        trial = parts.copy()
        for t in ids:
            trial[t] = change[t]
        if len(ids) == 1:
            t = ids[0]
            patch = parts[t].symmetric_difference(trial[t])
            if not any(
                j != t
                and p.intersects(patch)
                and seam_review.through(trial[t], p)
                and patch.difference(p).area < 0.001
                for j, p in enumerate(parts)
            ):
                continue
        if any(
            set(r["strokes"]).intersection(t + 1 for t in ids)
            for r in seam_review.contact_risks(trial)
        ):
            continue
        yield rule, trial, ids


def seated_check(gate, k, row, part, others):
    proof = seated_pie(row, part, others)
    if not proof:
        return
    vec = row["features"]
    ids = gate.reference_ids(k, row["name"], vec)
    if len(ids) < 2:
        return
    model = gate.model(ids, vec[0])
    metrics = pie_rules.score(model, (None, proof))
    if not metrics["reason"]:
        row.update(**metrics, seat_check={"previous": row["reason"], "edge": "右缘"})


def recover(
    k,
    result,
    changes,
    gate,
    outline,
    check,
    ownership,
    *,
    joint=False,
    peers=None,
    allow_islands=True,
):
    from engine.joint_regions import aligned_guides

    parts, *rest = result
    parts = list(parts)
    rows = gate["checks"]
    names = [r["name"] for r in rows]
    ink = result[-1]

    def failed(rows):
        return {i for i, r in enumerate(rows) if r["reason"]}

    def review(ps, checks):
        for i in failed(checks):
            row = checks[i]
            if row.get("segment_error") or not solid(ps[i]):
                continue
            others = ps[:i] + ps[i + 1 :]
            try:
                seated_check(outline, k, row, ps[i], others)
                second_measure(outline, k, row, ps[i], others, ink)
                if peers and row["reason"]:
                    from engine.peer_review import (
                        consensus,
                        local_proportions,
                        terminal_fit,
                    )

                    proof = terminal_fit(row, ps[i], ink, others) or consensus(
                        k,
                        row,
                        ps[i],
                        ink,
                        others,
                        peers,
                        outline.vectors,
                        local=local_proportions(i, ps, checks, ink),
                    )
                    if proof:
                        row.update(reason="", peer_check=proof)
            except (ValueError, IndexError):
                pass
        seam_review.audit(checks, seam_review.contact_risks(ps))
        seam_review.audit(checks, ownership(names, ps)[1])
        if peers:
            from engine.peer_review import branches, excursions

            seam_review.audit(checks, excursions(ps, names))
            seam_review.audit(checks, branches(ps, checks))

    review(parts, rows)
    for _ in range(len(failed(rows)) if peers and joint else 3):
        bad = failed(rows)
        if not bad:
            break
        best = None
        from engine.island_search import candidates as islands

        for rule, trial, ids in local_candidates(
            parts,
            bad,
            names,
            joint=joint,
            extended=joint and peers is not None,
            islands=islands(k, parts, bad, names, peers) if allow_islands else (),
        ):
            repairs = []
            if joint:
                # Straightening the bar can expose a second crossing. Rebuild
                # its trapezoid before checking both sides of the new bridge.
                trial, repairs = ownership(names, trial, apply=True)
                touched = set(ids)
                for repair in repairs:
                    affected = {t - 1 for t in repair["strokes"]}
                    if not touched.intersection(affected):
                        break
                    touched.update(affected)
                else:
                    ids = sorted(touched)
                if any(t - 1 not in ids for r in repairs for t in r["strokes"]):
                    continue
            if joint and rule == "独立横竖复原交叉":
                from engine.island_search import order_crossing

                ids = order_crossing(trial, names, ids)
            candidate = list(rest)
            if joint:
                candidate[1] = aligned_guides(trial, names, ids, rest[1])
            after = (
                check(k, (trial, *candidate), joint=True)
                if joint
                else check(k, (trial, *candidate))
            )
            for i, r in enumerate(rows):
                if (
                    i not in ids
                    and not r["reason"]
                    and after[i]["reason"]
                    and not any(
                        parts[i].intersects(ps[t]) for t in ids for ps in (trial, parts)
                    )
                ):
                    after[i] = r
            if joint:
                # Existing seam evidence applies only to the identical shape
                # and identical cut surfaces. Neighbor IDs may have changed.
                for j, prior in enumerate(rows):
                    if (
                        j not in ids
                        and prior.get("seam_check")
                        and not prior["reason"]
                        and prior["seam_check"]["previous"] == after[j]["reason"]
                        and prior["features"] == after[j]["features"]
                    ):
                        boundary = parts[j].boundary
                        old = unary_union([parts[t] for t in ids])
                        new = unary_union([trial[t] for t in ids])
                        if boundary.intersection(old).equals(
                            boundary.intersection(new)
                        ):
                            after[j] = dict(prior)
            if joint and rule == "撇缘归还竖钩起笔":
                for i in ids:
                    outline.confirm_corners(
                        k,
                        names[i],
                        after[i],
                        trial[i],
                        candidate[1][i],
                        ink,
                        trial[:i] + trial[i + 1 :],
                    )
            review(trial, after)
            if rule == "贯穿横下撇头平接":
                from engine.outline_witness import support

                for i in ids:
                    if "折" not in names[i] or after[i]["reason"] not in (
                        "整体差异",
                        "局部差异",
                    ):
                        continue
                    proof = support(k, after[i], trial[i], ink, outline, seated=True)
                    if proof:
                        after[i].update(reason="", peer_check=proof)
                review(trial, after)
            residual = failed(after)
            if not residual < bad:
                continue
            # A partial repair can destroy the junction needed by a better proposal.
            if best is None or len(residual) < best[0]:
                best = len(residual), trial, after, candidate, repairs, rule, ids
            if not residual or not (peers and joint):
                break
        if best is None:
            break
        _, parts, rows, rest, repairs, rule, ids = best
        changes.extend(dict(r, kind="ownership") for r in repairs)
        changes.append(
            {"kind": "ownership", "rule": rule, "strokes": [i + 1 for i in ids]}
        )
    if peers and failed(rows) and all(map(solid, parts)):
        from engine.outline_witness import support

        for i in sorted(failed(rows)):
            proof = support(k, rows[i], parts[i], ink, outline)
            if not proof:
                break
            rows[i].update(reason="", peer_check=proof)
        if not failed(rows):
            review(parts, rows)
    return (parts, *rest), rows


def second_measure(gate, k, row, part, others, ink):
    """Use a second physical measurement only on the originally failed feature."""
    from engine import corner_profile

    reason = row["reason"]
    vec = row.get("features")
    if not vec or not reason or row.get("segment_error"):
        return
    form = vec[0]
    name = row["name"]
    from engine import native_evidence

    proof = (
        native_evidence.joined_rails(name, reason, part, ink, others)
        or native_evidence.crossing_profile(row, part, ink, others)
        or native_evidence.native_terminal(row, part, ink, others)
        or native_evidence.crossed_terminal(row, part, ink, others)
        or native_evidence.two_seats(row, part, ink, others)
        or native_evidence.folded_contact(row, part, ink, others)
        or native_evidence.seated_hook(row, part, ink, others)
        or native_evidence.rising_bar(row, part, ink, others)
    )
    if proof:
        row.update(reason="", native_check={"previous": reason, **proof})
        return

    if (
        form == "横倾折"
        and row.get("location_error") == "cannot isolate covered end"
        and reason == "笔段或覆盖区无法可靠定位"
    ):
        proof = native_evidence.slanted_frame(part, ink, others)
        if proof:
            row.update(reason="", native_check={"previous": reason, **proof})
            return
    if reason in ("缺少同类样本", "仅有一笔独立样本"):
        proof = native_evidence.rare(name, form, part, ink)
        if proof:
            row.update(reason="", native_check={"previous": reason, **proof})
            return
    if reason == "横尾高度异常" and form == "垂竖折" and vec[2:] == ["有", "无", "无"]:
        m = row["measurement"]
        if m["outliers"] == ["横尾高度"] and corner_profile.exposed(part, ink) > 0.99:
            levels = band(part, 0)
            if levels and native_evidence.cap(part, ink, *levels):
                row.update(
                    reason="",
                    native_check={
                        "previous": reason,
                        "height": m["features"]["横尾高度"],
                    },
                )
        return
    # A covered start can coincide with a single clean cut across the
    # horizontal rail. Check the entire silhouette, including the cut.
    if (
        form == "类似横折提"
        and vec[1:] == ["无", "无", "有", "无"]
        and row.get("location_error") == "cannot isolate covered end"
    ):
        seams = seam_review.intervals(part, ink)
        if len(seams) != 1 or len(seams[0].coords) != 2:
            return
        edge = seams[0]
        span = band(part, 0)
        if (
            not span
            or abs(edge.bounds[1] - span[0]) > 1
            or abs(edge.bounds[3] - span[1]) > 1
            or abs(edge.bounds[0] - part.bounds[0]) > 1
            or edge.length > 1.25 * (span[1] - span[0])
            or not any(
                q.boundary is not None and q.boundary.buffer(0.1).covers(edge)
                for q in others
            )
        ):
            return
        target = ["常规横折提", "无", "无", "无", "无"]
        alt = gate.compare(k, "横折提", target, part, None, others, ink)
        if not alt["reason"] and alt["samples"] >= 3:
            row.update(
                alt,
                features=vec,
                body_name="横折提",
                body_class=target,
                analog_check=reason,
            )
        return
    if reason == "缺少同类样本":
        equivalent = {
            "类似竖": ("竖", "垂竖"),
            "类似竖提": ("竖提", "垂竖提"),
            "类似横折提": ("横折提", "常规横折提"),
            "类似撇": ("撇", "长撇"),
            "类似点": ("点", "常规点"),
        }.get(form)
        if equivalent and vec[3:] == ["无", "无"]:
            label, base = equivalent
            target = [base, *vec[1:]]
            alt = gate.compare(k, label, target, part, None, others, ink)
            if not alt["reason"] and alt["samples"] >= 2:
                row.update(
                    alt,
                    features=vec,
                    body_name=label,
                    body_class=target,
                    analog_check=reason,
                )
        return
    if form == "齐横" and vec[2] == "有" and reason in ("局部差异", "尾部两侧外伸异常"):
        proof = native_evidence.seated_serif(part, ink, others)
        if proof:
            row.update(reason="", native_check={"previous": reason, **proof})
            return
    if reason == "笔身粗细异常" and form == "齐横" and vec[2:] == ["有", "有", "无"]:
        # On a short arm the cap budget consumes the shaft; compare the full
        # parallel run and the exposed terminal before accepting a clipped start.
        proof = native_evidence.horizontal(
            part, ink, others
        ) or native_evidence.clipped_cap(part, ink, others)
        if not proof:
            return
        width, span = proof
        ids = gate.reference_ids(k, name, vec)
        if len(ids) < 2:
            return
        expected, tol = gate.model(ids, form)[2:4]
        if abs(width - expected[0]) > tol[0]:
            return
        if corner_profile.exposed(part, ink) < 0.75:
            return
        row.update(
            reason="",
            rail_check={
                "previous": reason,
                "width": round(width, 2),
                "span": round(span, 2),
            },
        )
        return
    if reason == "笔身粗细异常" and form == "常规竖钩" and row.get("widths"):
        # Both rails must be native except for complete rectangular crossings.
        # Only the
        # absolute width failed. Keep the normal local and global limits.
        w = row["widths"][0]
        levels = band(part, 1)
        contacts = [p for p in others if part.intersects(p)]
        if contacts:
            from engine.seam_review import intervals, through

            cuts = intervals(part, ink)
            if (
                len(cuts) != 2 * len(contacts)
                or corner_profile.exposed(part, ink) < 0.90
            ):
                return
            for q in contacts:
                h = band(q, 0)
                if not h or not levels or not through(part, q):
                    return
                cell = box(levels[0], h[0], levels[1], h[1])
                if cell.symmetric_difference(part.intersection(q)).area > 0.001:
                    return
                if sum(q.buffer(0.2).covers(c) for c in cuts) != 2:
                    return
        if (
            not levels
            or abs(levels[1] - levels[0] - w) > 0.2
            or (not contacts and corner_profile.exposed(part, ink) < 0.999)
            or row["whole"] > row["limits"][0]
            or row["local"] > row["limits"][1]
        ):
            return
        ids = gate.reference_ids(k, name, vec)
        if len(ids) < 2:
            return
        ref = gate.model(ids, form)[2][0]
        if not 0.78 <= w / ref <= 1.15:
            return
        row.update(
            reason="",
            rail_check={"previous": reason, "width": w, "reference": float(ref)},
        )
        return
    if reason == "折后倾角异常" and form == "齐横弧折":
        # A short hook amplifies the same lateral drift. Require actual
        # crossing evidence and independent agreement on the full corner sequence.
        if row.get("measurement", {}).get("outliers") != ["折后倾角"] or not any(
            seam_review.through(part, q) and part.intersection(q).area > 1
            for q in others
        ):
            return

        ids = gate.independent(k, name, vec)
        proof = corner_profile.evidence(
            row,
            part,
            part,
            ink,
            [gate.profiles[j] for j in ids],
            others,
            crossing_angle=True,
        )
        if proof:
            row.update(reason="", corner_check=dict(proof, previous=reason))
