"""Warp donors, polygonize interior edges, and assign faces to ordered strokes."""

import heapq
import json
import math
import sys
import traceback
from collections import defaultdict
from pathlib import Path

# CLI workers load both engine.* packages and sibling modules.
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import cv2 as cv
import numpy as np
import shapely as sh
from assignment import isolated_swaps
from components import partitions
from frame import detached_frame
from contacts import stem_contact
from edge_retry import edge_failures
from junctions import adjust
from ownership import inspect as ownership_checks, band
from contact_recut import proposals, terminal_contacts
from rails import straighten
from pie_rules import falling_candidates
from shape_guard import inspect_shapes, load_bank
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union
from transfer import (
    lookup,
    spatial_sample,
    outline,
    alternatives,
    fit,
    donor,
    glyph,
    catalog,
    chars,
    out,
    parse,
    raster,
    run,
    seq,
    shape,
)
from engine.assignment_quality import (
    assign_faces,
    audit_axes,
    contact_chord,
    resolve_contacts,
    review_rank,
    short_contact,
)
from engine.shoulder_contacts import restore_returns
from engine.subclass_match import retry_order
from engine.joint_seam import candidates as joint_candidates, frame_bridge
from engine import covered_spurs, seam_review, rejected_layout, segment_checks
from bench.stroke_summary import visible


def attempt(k, mode, retry=None, *, reach=106, native_only=False, window=31, directed=False, anchored=None):
    if mode in (8, 9, 10, 11):
        from engine.skeleton_projection import project_guides
        source = project_guides(k, 10 if mode == 11 else mode)
    else:
        source = run(k, mode, retry)
    raw, ink, nodes, target, paths, guides, matches, cuts, locks = source
    masks = [raster([p + [0, 110] for p in r]) for r in paths]
    comb = np.maximum.reduce(masks)
    blur = lambda im: cv.GaussianBlur(im, (9, 9), 1.8)
    flow = cv.calcOpticalFlowFarneback(
        blur(comb), blur(target), None, 0.6, 5, window, 6, 7, 1.5, 0
    )

    def warp(p):
        x, y = np.clip(np.rint((p + [0, 110]) * 0.375).astype(int), 0, 383).T
        return p + flow[y, x] / 0.375

    shapes = [
        shape([(p, Polygon(p).buffer(0), None, None) for p in map(warp, r)])
        for r in paths
    ]
    guides = [warp(p) for p in guides]
    # Match the projected seam to concave vertices of the actual outline.
    corners = []
    tangents = {}
    loops = parse(raw)
    for pts, poly, lines, N in loops:
        for v in N:
            i = np.argmin(np.linalg.norm(pts - v, axis=1))
            u = v - pts[i - 1]
            w = pts[(i + 1) % len(pts)] - v
            if math.atan2(u[0] * w[1] - u[1] * w[0], u @ w) > 0.21:
                corners.append(v)
                tangents[tuple(v)] = np.array(
                    [-u / np.linalg.norm(u), w / np.linalg.norm(w)]
                )
    corners = np.array(corners)

    def snap(p):
        d = np.linalg.norm(nodes - p, axis=1)
        if len(corners):
            e = np.linalg.norm(corners - p, axis=1)
            if e.min() < min(d.min() + 12, 34):
                return corners[e.argmin()]
        return nodes[d.argmin()] if d.min() < 25 else p

    sh.prepare(ink)

    def interior(a, b):
        return all(ink.covers(Point(a * t + b * (1 - t))) for t in [0.12, 0.5, 0.88])

    edges = {}

    def add(a, b, source):
        if np.linalg.norm(b - a) < 4 or not interior(a, b):
            return
        key = tuple(sorted([tuple(a), tuple(b)]))
        if key not in edges:
            edges[key] = source

    for cut in (() if native_only else cuts):
        a, b = warp(cut)
        if directed:
            from engine.skeleton_projection import directed_snap
            u = directed_snap(a, b, nodes, corners)
            v = directed_snap(b, a, nodes, corners)
        else:
            u, v = snap(a), snap(b)
        pair = locks.get(tuple(map(tuple, cut)))
        if pair is not None and not np.array_equal(pair, [u, v]):
            add(*pair, "topology")
            continue
        if np.linalg.norm(u - v) < np.linalg.norm(a - b) * 1.9:
            add(u, v, "transfer")
    # When template blocks touch, the new seam can be absent in both donors.
    contacts = []
    seams = []
    names = [s[0] for s in seq(k)]
    for i, p in enumerate(corners):
        for q in corners[:i]:
            length = np.linalg.norm(p - q)
            if length > reach:
                continue
            # A short contact can lie within the usual boundary exclusion zone.
            if length <= 30:
                stem = stem_contact(ink, p, q, shapes, names)
                if stem is not None:
                    contacts.append((p, q, stem))
            aligned = contact_chord(p, q, tangents)
            key = tuple(sorted((tuple(p), tuple(q))))
            if length < 4 or ink.boundary.distance(Point((p + q) / 2)) < 3:
                if not aligned or not short_contact(ink, LineString(key), shapes):
                    continue
                edges.setdefault(key, "short-contact")
            else:
                add(p, q, "junction")
            if aligned and key in edges:
                seams.append(key)
    for a, b, stem in contacts:
        if any(
            stem.intersection(other).area > 0.01
            for _, _, other in contacts
            if other is not stem
        ):
            continue
        # Keep the entire top of the lower stroke with its shaft.
        for edge in list(edges):
            if stem.contains(LineString(edge).centroid):
                del edges[edge]
        edges.pop(tuple(sorted((tuple(a), tuple(b)))), None)
        add(a, b, "stem-contact")
    # A traced operand partitions ink, not just the transfer bounding box.
    # Add its actual contact chords before assigning faces to either side.
    if anchored:
        from engine.spatial_retry import trim_contact_guide
        remainder = ink.difference(anchored.region)
        for index, part in enumerate(anchored.native):
            j = anchored.ids[index]
            guides[j] = trim_contact_guide(guides[j], part, remainder)
            for other in [*anchored.native[:index], remainder]:
                for seam in seam_review.shared_edges(part, other):
                    for a, b in zip(seam.coords, list(seam.coords)[1:]):
                        edges[tuple(sorted((a, b)))] = "native-contact"
    net = unary_union([ink.boundary] + [LineString(e) for e in edges])
    faces = [g for g in polygonize(net) if ink.contains(g.representative_point())]
    scores = (
        sh.area(sh.intersection(np.array(faces)[:, None], np.array(shapes)[None, :]))
        / np.array([g.area for g in faces])[:, None]
    )
    if lookup.get() == "regions":
        from components import detached_layout
        from transfer import structures
        regions = detached_layout(k, structures[k], catalog["models"], ink) or [(list(range(len(shapes))), ink)]
        allowed = np.zeros_like(scores, dtype=bool)
        for ids, region in regions:
            allowed[:, ids] = sh.contains(region, sh.point_on_surface(faces))[:, None]
        scores[~allowed] = -1
    if anchored:
        inside = sh.contains(anchored.region, sh.point_on_surface(faces))
        upper = np.isin(np.arange(len(shapes)), anchored.ids)
        scores[inside[:, None] != upper[None, :]] = -1
    owner = assign_faces(faces, shapes, scores, mode)

    def merge(j):
        return unary_union([f for f, v in zip(faces, owner[:, j]) if v])

    # Fill short gaps between arms only through faces inside the target.
    neighbors = defaultdict(list)
    for i, j in zip(
        *np.where(
            np.triu(sh.touches(np.array(faces)[:, None], np.array(faces)[None, :]), 1)
        )
    ):
        if faces[i].intersection(faces[j]).length > 1:
            neighbors[i].append(j)
            neighbors[j].append(i)
    # Missing strokes must retry placement. A cell already claimed by a
    # neighbor is not a substitute, even when a projected edge grazes it.
    for j in range(len(shapes)):
        if not owner[:, j].any():
            continue
        for _ in range(6):
            parts = sorted(sh.get_parts(merge(j)), key=lambda p: -p.area)
            if len(parts) < 2:
                break
            src = [
                i
                for i, f in enumerate(faces)
                if owner[i, j] and parts[0].contains(f.representative_point())
            ]
            queue = [(0, int(i), []) for i in src]
            seen = set()
            while queue:
                cost, i, via = heapq.heappop(queue)
                if cost > 9000:
                    break
                if i in seen:
                    continue
                seen.add(i)
                if owner[i, j] and i not in src:
                    owner[via, j] = True
                    break
                for a in neighbors[i]:
                    if a not in seen and (not anchored or scores[a, j] >= 0):
                        heapq.heappush(
                            queue,
                            (
                                cost + (1 - scores[a, j]) * faces[a].area + 5,
                                a,
                                via + [a],
                            ),
                        )
    # remove small stray islands and give them to a touching stroke
    for j, g in enumerate(shapes):
        parts = sorted(sh.get_parts(merge(j)), key=lambda p: -p.area)
        for part in parts[1:]:
            if part.area > max(parts[0].area * 0.42, 1600):
                continue
            idx = [
                i
                for i, f in enumerate(faces)
                if owner[i, j] and part.contains(f.representative_point())
            ]
            adj = [
                a for i in idx for a in neighbors[i]
                if not owner[a, j] and (not anchored or scores[a, j] >= 0)
            ]
            if not adj:
                continue
            owner[idx, j] = False
            candidates = np.where(owner[adj].any(0))[0]
            for i in idx:
                if not owner[i].any():
                    owner[
                        i,
                        max(
                            candidates,
                            key=lambda t: (
                                scores[i, t]
                                + faces[i].intersection(merge(t)).length / 200
                            ),
                        ),
                    ] = True
    final = [merge(j) for j in range(len(shapes))]
    resolve_contacts(
        final, [s for s in seams if s in edges], locked=anchored.ids if anchored else ()
    )
    restore_returns(final, names, loops, tangents, edges, ink, anchored.ids if anchored else ())
    final = straighten(k, final, ink, guides)
    if lookup.get() == "regions":
        from engine.native_regions import restore
        for ids, region in regions:
            native = restore([seq(k)[i][0] for i in ids], region)
            if native:
                for i,p in zip(ids,native,strict=True):
                    final[i] = p
    if mode == 5:
        # Each operand must account for exactly its own ink, including holes.
        groups = [unary_union([final[i - 1] for i in m["slots"]]) for m in matches]
        op = catalog["models"][k]["glyph"]["operator"]
        if not any(
            all(a.symmetric_difference(b).area < 0.01 for a, b in zip(groups, pair))
            for pair in partitions(ink, op)
        ):
            raise ValueError("stroke escaped its component")
    if anchored:
        for j, part in zip(anchored.ids, anchored.native, strict=True):
            final[j] = part
    return final, shapes, guides, matches, edges, faces, ink


banks = load_bank()


def refine(k, result):
    final, shapes, guides, matches, edges, faces, ink = result
    changes = adjust(k, final, ink, guides)
    names = [s[0] for s in seq(k)]
    final, repairs = ownership_checks(names, final, apply=True)
    from engine.intersecting_stems import restore as restore_crossing_stems
    final, caps = restore_crossing_stems(final)
    repairs.extend(caps)
    # A frame stem crossing a falling stroke has overlapping ink, not an
    # exposed shoulder. Keep the seam test only for genuine shared edges.
    crossings = [r["strokes"] for r in repairs if r["rule"] == "穿撇的竖笔缺少上端"]
    changes = [
        c for c in changes if c["kind"] != "shoulder" or c["strokes"] not in crossings
    ]
    changes.extend(dict(kind="ownership", **r) for r in repairs)
    return (final, shapes, guides, matches, edges, faces, ink), changes


def group_checks(k, result, *, joint=False):
    rows = outline.check(k, seq(k), result[0], result[3], result[2], result[6], joint=joint)
    return audit_axes(rows, result[0], result[1])


def resolve_shape(k, names, original, changes, checks):
    # A stronger donor overlap is not evidence of better stroke identity.
    # Compare complete candidates only after all junction repairs.
    before = [r.get("whole", 1) for r in checks]
    best = None
    modes = [0, 1, 2, 3]
    if len(names) > 3 and [s[1] for s in seq(k)[:3]] == ["口"] * 3:
        modes.append(4)
    for mode in modes:
        try:
            alt, log = refine(k, attempt(k, mode))
            if not all(
                p.geom_type == "Polygon" and p.is_valid and not p.is_empty
                for p in alt[0]
            ):
                continue
            fit = min(
                a.intersection(b).area / (a.union(b).area or 1)
                for a, b in zip(alt[0], alt[1])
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
            failed = [(a,b) for a,b in zip(checks,rows) if a.get("reason")]
            local_fix = bool(failed) and gain > 0 and all(
                a["reason"] == "局部差异" and a["local"] - b.get("local", 1) >= .20
                and b.get("whole", 1) <= a["whole"] for a,b in failed
            )
            if gain < .20 and local_fix and (ownership_checks(names, alt[0])[1]
                                              or edge_failures(alt[0])):
                continue
            if (gain < .20 and not local_fix) or max(after) > .35:
                continue
            if (
                unary_union(alt[0]).symmetric_difference(unary_union(original[0])).area
                > 0.01
            ):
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
        for mode in (2, 0, 3, 1):
            if trials >= 12:
                break
            trials += 1
            try:
                retry = original[3], slots, {(m["char"], m["source"] - 1)}
                alt, log = refine(k, attempt(k, mode, retry))
                ps = alt[0]
                if not all(
                    p.geom_type == "Polygon" and p.is_valid and not p.is_empty
                    for p in ps
                ):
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
                if any(
                    b.get("whole", 1) > a.get("whole", 1) + 0.05
                    for a, b in zip(before, after)
                ):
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
    original[3][0]["edge_retry"] = dict(
        strokes=sorted(failed), changed=[], trials=trials
    )
    return original, changes


def correct_assignment(k, names, result, changes, checks):
    final, _, guides, _, _, _, ink = result
    if ink.geom_type != "MultiPolygon":
        return
    for i, j, refs in isolated_swaps(names, final, ink, checks, banks, k):
        # A guide from the misplaced block can reverse the new stroke.
        # Project a validated same-name reference onto each corrected outline.
        projected = []
        for idx, r in zip((j, i), refs):
            c, slot = r["donor"], r["slot"] - 1
            line = np.asarray(glyph(c)["medians"][slot])
            if len(line) < 2 or seq(c)[slot][0] != r["name"]:
                break
            bounds = donor(c, slot, 1)[1]
            projected.append(
                fit(line, bounds, np.array(final[idx].bounds).reshape(2, 2))
            )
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
    for mode in (0, 1, 2, 3):
        try:
            alt = attempt(k, mode)
            avoid = set()
            for trial in range(4):
                empty = {i + 1 for i, g in enumerate(alt[0]) if g.is_empty}
                if not empty:
                    alt, log = refine(k, alt)
                    checks = inspect_shapes(names, alt[0], banks, k)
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


def outline_path(g):
    def ring(r):
        return (
            "M "
            + " L ".join("%.10g %.10g" % (x, y) for x, y in list(r.coords)[:-1])
            + " Z"
        )

    return " ".join(
        ring(r)
        for part in sh.get_parts(g)
        for r in [part.exterior, *part.interiors]
        if part.area > 0
    )


def failures(checks):
    return {r["stroke"] for r in checks if r["reason"]}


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
            if unary_union(proposal).symmetric_difference(unary_union(parts)).area > .001:
                continue
            alt = (proposal, *result[1:])
            after = group_checks(k, alt)
            if after[i]["reason"] or not failures(after) < failures(checks):
                continue
            if ownership_checks([s[0] for s in seq(k)], proposal)[1]:
                continue
            result, checks = alt, after
            log.append(dict(kind="ownership", rule="覆盖接缝毛刺",
                            strokes=[i+1,j+1], area=round(parts[i].area-fixed.area, 3)))
            break
    return result, checks, log


def repair_seam_slivers(k, names, result, checks, changes):
    # A backtracking seam can occur in the middle of an exposed edge too.
    for slot in sorted(failures(checks)):
        i = slot - 1
        if checks[i]["reason"] not in ("右缘转角异常", "局部差异", "笔段或覆盖区无法可靠定位", "笔身局部宽度突变"):
            continue
        parts = result[0]
        for fixed, joined, h in covered_spurs.seam_slivers(parts, i):
            proposal = list(parts)
            proposal[i], proposal[h] = fixed, joined
            proposal, shared = ownership_checks(names, proposal, apply=True)
            if any(set(log["strokes"]) != {slot, h+1} or
                   log["rule"] != "贯穿两笔共享完整交叉区" for log in shared):
                continue
            if unary_union(proposal).symmetric_difference(unary_union(parts)).area > .001:
                continue
            alt = (proposal, *result[1:])
            after = group_checks(k, alt)
            if after[i]["reason"] or not failures(after) < failures(checks):
                continue
            if after[h]["reason"] and (after[h]["reason"] != checks[h]["reason"]
                    or after[h].get("local", 0) > checks[h].get("local", 0)):
                continue
            if ownership_checks(names, proposal)[1]:
                continue
            result, checks = alt, after
            changes.extend(dict(kind="ownership", **entry) for entry in shared)
            changes.append(dict(kind="ownership", rule="接缝细刺归还邻笔",
                                strokes=[slot,h+1], area=round(parts[i].area-fixed.area, 3)))
            break
    return result, checks


def retry_covered_seam(k, names, result, changes, checks):
    """Use an independent component fit to propose a local seam, not a new glyph."""
    targets = {r["stroke"] for r in checks if r.get("location_error") == "cannot isolate covered end"}
    if not targets or len(result[3]) != 1:
        return result, checks
    try:
        alt, _ = refine(k, attempt(k, 3))
        if len(alt[3]) < 2:
            return result, checks
        for source in alt[3]:
            slots = set(source["slots"])
            if not slots & targets:
                continue
            ids = [i-1 for i in sorted(slots)]
            old, new = [[r[0][i] for i in ids] for r in (result, alt)]
            if any(p.geom_type != "Polygon" or not p.is_valid or p.is_empty
                   for p in old+new):
                continue
            # Only move small amounts of ink between strokes of one component.
            if (unary_union(old).symmetric_difference(unary_union(new)).area > .01
                    or any(a.symmetric_difference(b).area > .05*a.area for a,b in zip(old,new))):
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
            changes.append(dict(kind="ownership", rule="部件接缝重定位",
                                strokes=sorted(slots), seam_source=source))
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
            "左缘转角异常", "右缘转角异常", "尾部两侧外伸异常", "局部差异", "笔身局部宽度突变"
        ):
            continue
        best = None
        for j, other in enumerate(names):
            if frame:
                if j != i+1:
                    continue
            elif i == j or "撇" not in (names[i], other):
                continue
            pair = tuple(sorted((i,j)))
            if pair in seen:
                continue
            seen.add(pair)
            parts = result[0]
            a, b = parts[i], parts[j]
            bridge = frame_bridge(a,b) if frame else None
            for left, right, line in joint_candidates(a, b, bridge):
                # Preserve the exact intersection with any third stroke.
                moved = a.symmetric_difference(left).union(b.symmetric_difference(right))
                if any(moved.intersection(p).area > .001 for n,p in enumerate(parts)
                       if n not in pair and p.is_valid):
                    continue
                proposal = list(parts)
                proposal[i], proposal[j] = left, right
                alt = (proposal, *result[1:])
                after = group_checks(k, alt)
                if failures(after) & {slot,j+1} or not failures(after) < failures(checks):
                    continue
                if ownership_checks(names, proposal)[1]:
                    continue
                # Both models passed. Prefer the narrow contact between the
                # two caps over a long cut across the lower stroke's serif.
                rank = (len(failures(after)), line.length,
                        sum(after[t].get("local", 0) for t in pair),
                        left.symmetric_difference(a).area+right.symmetric_difference(b).area)
                if best is None or rank < best[0]:
                    change = dict(kind="ownership", rule="框部竖头接缝" if frame else "相邻笔画联合切分",
                                  strokes=[n+1 for n in pair], seam=list(line.coords))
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
            failed = {n-1 for n in failures(checks)}
            for ids, replacements in generate(names, result[0], failed, band):
                if changed.intersection(ids):
                    continue
                old = [result[0][i] for i in ids]
                if unary_union(old).symmetric_difference(unary_union(replacements)).area > .001:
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
                    transfers.append(dict(kind="ownership", rule="接缝尖刺沿双侧笔缘复位",
                                          strokes=[j+1,h+1]))
                if transfers and unary_union(parts).symmetric_difference(unary_union(result[0])).area > .001:
                    continue
                alt = (parts, *result[1:])
                rows = group_checks(k, alt)
                # A missing class or a global mismatch may outlive a
                # geometrically proven terminal fix. Keep the review flag.
                if generate is terminal_contacts:
                    if any(r["reason"] and r["reason"] != c["reason"] for r,c in zip(rows,checks)):
                        continue
                elif not failures(rows) < failures(checks):
                    continue
                if ownership_checks(names, parts)[1]:
                    continue
                result, checks = alt, rows
                changed.update(ids)
                changes.append(dict(kind="ownership", rule=rule, strokes=[i+1 for i in ids]))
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
    if unary_union(result[0]).symmetric_difference(unary_union(adjusted)).area > .01:
        return result, rows
    alt = (adjusted, *alt[1:])
    checks = group_checks(k, alt)
    if final_review:
        seam_review.review(k, catalog, alt, checks)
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
        if parts[i].union(parts[j]).symmetric_difference(fixed.union(parts[j])).area > .001:
            continue
        parts[i] = fixed
        alt = (parts, *result[1:])
        rows = group_checks(k, alt)
        if not failures(rows) < failures(checks) or slot in failures(rows):
            continue
        if ownership_checks(names, parts)[1] or any(seam_review.contact_risks(parts)):
            continue
        result, checks = alt, rows
        changes.append(dict(kind="ownership", rule="沿直线接缝消除端部重叠", strokes=[slot,j+1]))
    return result, checks


def recut(k, result, changes, prior=None):
    names = [s[0] for s in seq(k)]
    checks = group_checks(k, result)
    if prior and checks == prior["checks"]:
        return result, changes, prior
    initial = prior["initial"] if prior else sorted(failures(checks))
    before = (
        prior["before"]
        if prior
        else [outline_path(g) for g in result[0]]
        if initial
        else []
    )
    result, checks = repair_terminal_overlap(k, names, result, checks, changes)
    result, checks = retry_covered_seam(k, names, result, changes, checks)
    result, checks = repair_joint(k, names, result, checks, changes)
    result, checks = repair_seam_slivers(k, names, result, checks, changes)
    # A tiny hole and a spur can occur at different crossings of the same
    # stroke. Test them together, before spending retries on other slots.
    for slot in sorted(failures(checks)):
        i = slot - 1
        if names[i] != "撇" or checks[i]["reason"] not in (
            "左缘转角异常", "右缘转角异常", "空笔、断裂或孔洞"
        ):
            continue
        parts = result[0]
        for new, log in falling_candidates(parts, names, i):
            proposal = list(parts)
            proposal[i] = new
            if unary_union(proposal).symmetric_difference(unary_union(parts)).area > .001:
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
        def options(match, slot):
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
                raw = attempt(k, 0, dict(matches=result[3], slot=slot, pool=pool))
                new = next(n for n in raw[3] if slot in n["slots"])
                trial["candidate"] = new["char"]
                alt, repairs = refine(k, raw)
                correct_assignment(
                    k, names, alt, repairs, inspect_shapes(names, alt[0], banks, k)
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
                if (
                    unary_union(alt[0])
                    .symmetric_difference(unary_union(result[0]))
                    .area
                    > 0.01
                ):
                    trial["reason"] = "墨迹变化"
                    continue
                def risks(candidate):
                    return {
                        (r["rule"], tuple(r["strokes"]))
                        for r in ownership_checks(names, candidate[0])[1]
                    }
                if any(checks[n-1].get("geometry", {}).get("contact") for n in bad):
                    # A donor change must repair the contact itself. Do not
                    # trade a different passing stroke for a shifted guide.
                    if any(a.symmetric_difference(b).area > .01 or
                           checks[i]["subclass"] != after[i]["subclass"]
                           for i,(a,b) in enumerate(zip(result[0],alt[0])) if i+1 not in bad):
                        trial["reason"] = "接缝重试改变已通过笔画"
                        continue
                    if any(result[0][n-1].equals(alt[0][n-1]) for n in bad-remaining
                           if checks[n-1].get("geometry", {}).get("contact")):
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
    if failures(checks) and all(p.geom_type == "Polygon" and p.is_valid and not p.is_empty
                                for p in result[0]):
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


def align_region_guides(k, result):
    """Re-fit misplaced guides without altering the cut or validation priors."""
    from transfer import choices

    final, _, guides, matches, *_ = result
    for match in matches:
        for slot in match["slots"]:
            i = slot - 1
            part = final[i]
            if part.is_empty or part.geom_type != "Polygon":
                continue
            line = LineString(guides[i])
            if line.intersection(part).length >= .75 * line.length:
                continue
            bounds = np.array(part.bounds).reshape(2, 2)
            if seq(k)[i][0] == "平点":
                from engine.native_regions import diagonal_axis
                try:
                    axis = diagonal_axis(part, "平点")
                except ValueError:
                    pass
                else:
                    if LineString(axis).within(part) and axis[0][1] > axis[-1][1]:
                        guides[i] = np.array(axis)
                        match.setdefault("native_guides", []).append(slot)
                        continue
            best = .75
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
                if coverage < .8:
                    continue
                prior = Polygon(fit(src[0][0][0], frame, bounds))
                if not prior.is_valid:
                    continue
                score = .65 * coverage + .35 * part.intersection(prior).area / part.union(prior).area
                if score > best:
                    best = score
                    guides[i] = candidate
                    match.setdefault("guide_sources", {})[slot] = [c, j + 1]


def defects(draft):
    from engine.joint_seam import solid
    return (sum(not solid(p) for p in draft[0]), sum(p.is_empty for p in draft[0]))


def joint_placement(k, raw, current):
    """Retry the original donor mapping before accepting a broken segmentation."""
    from engine.spatial_retry import joint_plans, recover_bodies
    from engine.joint_seam import solid

    best = current
    moved = []
    for plan in joint_plans(k, raw):
        try:
            trial = attempt(k, 0, dict(matches=plan, slot=-1))
            trial = recover_bodies(trial)
        except (ValueError, sh.errors.GEOSException):
            continue
        if defects(trial) >= defects(best) or any(
            solid(a) and not solid(b) for a, b in zip(current[0], trial[0], strict=True)
        ):
            continue
        if unary_union(trial[0]).symmetric_difference(trial[-1]).area > .001:
            continue
        moved = []
        for source, match in zip(raw[3], trial[3], strict=True):
            if not np.array_equal(source["bounds"], match["bounds"]):
                moved.extend(match["slots"])
                match["alignment"] = "joint-layout"
            prior = unary_union([trial[1][j-1] for j in match["slots"]])
            match["score"] = round(prior.difference(trial[-1]).area / max(prior.area, 1), 4)
        best = trial
        if not defects(best)[0]:
            break
    return best, sorted(moved)


def retry_junctions(k, names, result, checks, changes, prior=()):
    from engine.spatial_retry import folded_edges, horizontal_contacts, junctions
    from itertools import islice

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
            if unary_union(parts).symmetric_difference(unary_union(result[0])).area > .001:
                continue
            changed = set(log["strokes"])
            # Do not move any crossing or shared ink with an outside stroke.
            if any(
                (parts[i - 1] ^ result[0][i - 1]).intersection(other).area > .001
                for i in changed
                for j, other in enumerate(parts, 1) if j not in changed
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
    candidates = []
    for mode in range(1 if lookup.get() == "regions" else 3):
        try:
            result = attempt(k, mode)
        except (ValueError, sh.errors.GEOSException):
            if lookup.get() == "regions" or (mode == 2 and not candidates):
                raise
            continue
        final, shapes, guides, matches, edges, faces, ink = result
        overlaps = [
            a.intersection(b).area / (a.union(b).area or 1)
            for a, b in zip(final, shapes)
        ]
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
                nested = attempt(k, 7)
            except (ValueError, sh.errors.GEOSException):
                pass
            else:
                candidates.append((0, nested))
                result = min((result, nested), key=defects)
    if lookup.get() in ("order", "spatial") and defects(result)[0]:
        from engine.spatial_retry import counter_plan
        from engine.joint_seam import solid
        import transfer
        if not transfer.strict_operands.get():
            for _, raw in candidates:
                try:
                    proposal = counter_plan(k, raw)
                    if not proposal:
                        continue
                    plan, ids = proposal
                    alt = attempt(k, 0, dict(matches=plan, slot=-1))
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
    if (
        len(result[0]) > 3
        and [item[1] for item in seq(k)[:3]] == ["口"] * 3
        and min(
            a.intersection(b).area / (a.union(b).area or 1)
            for a, b in zip(result[0][:3], result[1][:3])
        )
        < 0.5
    ):
        try:
            alt = attempt(k, 4)
            detached = detached_frame(alt[6])
            if detached is None:
                raise ValueError("no independent frame")
            frame, _, rest = detached
            # When the donor has a different aspect ratio, prefer exact
            # reconstruction of all three strokes over donor IoU alone.
            exact = (all(a.equals(b) for a,b in zip(alt[0][:3], frame, strict=True))
                     and unary_union(alt[0][3:]).symmetric_difference(rest).area < .01)
            if (
                all(p.geom_type == "Polygon" and not p.is_empty for p in alt[0])
                and (exact or min(
                    a.intersection(b).area / (a.union(b).area or 1)
                    for a, b in zip(alt[0][:3], alt[1][:3])
                ) > 0.95)
            ):
                result = alt
                result[3][0]["alignment"] = "detached-frame"
        except (ValueError, sh.errors.GEOSException):
            pass
    # A projection valley can split off a shoulder or swallow a detached dot.
    # Retry with native connected regions, accepting only a strong fit on both sides.
    if (
        lookup.get() != "regions" and result[6].geom_type == "MultiPolygon"
        and min(
            a.intersection(b).area / (a.union(b).area or 1)
            for a, b in zip(result[0], result[1])
        )
        < 0.68
    ):
        try:
            alt = attempt(k, 5)
            if all(
                a.geom_type == "Polygon"
                and not a.is_empty
                and a.intersection(b).area / (a.union(b).area or 1) > 0.75
                for a, b in zip(alt[0], alt[1])
            ):
                result = alt
                result[3][0]["alignment"] = "connected-components"
        except (ValueError, sh.errors.GEOSException):
            pass
    # Retry a poor whole-pattern fit as separate components. Only adopt
    # it when every stroke has a strong and connected candidate.
    if (
        min(
            a.intersection(b).area / (a.union(b).area or 1)
            for a, b in zip(result[0], result[1])
        )
        < 0.5
    ):
        try:
            alt = attempt(k, 3)
            if (
                all(p.geom_type == "Polygon" and not p.is_empty for p in alt[0])
                and min(
                    a.intersection(b).area / (a.union(b).area or 1)
                    for a, b in zip(alt[0], alt[1])
                )
                > 0.68
            ):
                result = alt
                result[3][0]["alignment"] = "separate-components"
        except (ValueError, sh.errors.GEOSException):
            pass
    if any(g.is_empty for g in result[0]):
        # An identical name sequence can span unrelated operands. Retry as
        # separate components with a narrower leading radical.
        # A forced subdivision can also lose more strokes. Keep the strongest
        # complete draft available for bridge recovery, including mode zero.
        options = [result, *(r for _, r in candidates)]
        try:
            separate = attempt(k, 3)
            options.insert(0, separate)
            if defects(separate)[0] and len(separate[3]) == 1:
                sub = attempt(k, 6)
                sub[3][0]["alignment"] = "subspan"
                options.insert(0, sub)
        except (ValueError, sh.errors.GEOSException):
            pass
        result = min(options, key=defects)
    restored, moved = [], []
    if lookup.get() in ("order", "spatial") and defects(result)[0]:
        import transfer
        from engine.spatial_retry import recover_bodies

        # An uncut neck may depress the original overlap score. Give the
        # competing projections a chance to recover before discarding them.
        if not transfer.strict_operands.get():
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
                    i for i, (a, b) in enumerate(zip(raw[0], repaired[0], strict=True), 1)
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
    frames = {
        tuple(m["slots"]): m["bounds"] for m in result[3]
        if moved and m.get("alignment") == "joint-layout"
    }
    result, changes = refine(k, result)
    if restored:
        changes.insert(0, dict(kind="ownership", rule="按原字接缝补桥并分配主体墨区", strokes=restored))
    names = [s[0] for s in seq(k)]
    if lookup.get() == "regions" or catalog["models"][k]["glyph"].get("operator") == "⿻":
        align_region_guides(k, result)
    result, changes, gate = recut(k, result, changes)
    if not gate["passed"]:
        result, changes = resolve_shape(k, names, result, changes, gate["checks"])
    result, changes = retry_edges(k, names, result, changes)
    # Individual strokes supply guides only for proposed ownership swaps.
    # Every proposal must still pass the aggregate gate.
    if result[6].geom_type == "MultiPolygon" and failures(group_checks(k, result)):
        correct_assignment(
            k, names, result, changes, inspect_shapes(names, result[0], banks, k)
        )
    final, shapes, guides, matches, edges, faces, ink = result
    if any(g.is_empty for g in final):
        recovered = recover_unassigned(k, names)
        if recovered is None:
            # Keep the missing slot explicit so joint recuts can reconstruct it
            # from the other regions, without duplicating a neighbour.
            rows = group_checks(k, result)
            seam_review.audit(rows, seam_review.contact_risks(final))
            seam_review.audit(rows, ownership_checks(names, final)[1])
            gate.update(checks=rows, passed=False,
                        rejected_layout=rejected_layout.rejected(k, final))
            return result, changes, gate
        result, changes = recovered
        final, shapes, guides, matches, edges, faces, ink = result

    result, changes, gate = recut(k, result, changes, gate)
    result, changes, gate = check_junctions(k, names, result, changes, gate)
    # Recut can replace a donor and its repair log but retain the fitted frame.
    retained = sorted(
        j for m in result[3]
        if tuple(m["slots"]) in frames and np.array_equal(frames[tuple(m["slots"])], m["bounds"])
        for j in m["slots"]
    )
    if retained:
        changes.insert(0, dict(kind="layout", rule="按原字墨迹和相邻部件联合定位", strokes=retained))
    return result, changes, gate


def check_junctions(k, names, result, changes, gate):
    final, _, guides, _, _, _, ink = result
    if (
        not gate["passed"]
        and not any(r["reason"] == "笔画区域重复" for r in gate["checks"])
        and not ownership_checks(names, final)[1]
    ):
        for row, g, line in zip(gate["checks"], final, guides, strict=True):
            outline.confirm_corners(
                k, row["name"], row, g, line, ink, [p for p in final if p is not g]
            )
        if failures(gate["checks"]):
            seam_review.review(k, catalog, result, gate["checks"])
        gate["passed"] = not failures(gate["checks"])

    from engine.spatial_retry import conflict_zones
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
            result, gate["checks"] = retry_junctions(k, names, result, gate["checks"], extra, prior_zones)
        except (ValueError, sh.errors.GEOSException):
            pass
        else:
            changes.extend(extra)
    seam_review.audit(gate["checks"], ownership_checks(names, result[0])[1])
    audit_axes(gate["checks"], result[0], result[1])
    gate["rejected_layout"] = rejected_layout.rejected(k, result[0])
    gate["passed"] = not gate["rejected_layout"] and not failures(gate["checks"])
    return result, changes, gate


def final_recovery(k, result, changes, gate, *, peers=None):
    """Retry failed drafts and keep verified crossings for review only."""
    from engine import region_retry

    if gate["passed"] or gate.get("rejected_layout"):
        return result, changes, gate
    candidate = dict(gate, checks=[dict(row) for row in gate["checks"]])
    log = list(changes)
    try:
        alt, rows = region_retry.recover(
            k, result, log, candidate, outline, group_checks, ownership_checks, peers=peers
        )
        if failures(rows):
            # Start again from the selected cut. A partial local fix must
            # not erase the topology needed for a joint reassignment.
            log = list(changes)
            candidate["checks"] = [dict(row) for row in gate["checks"]]
            alt, rows = region_retry.recover(
                k, result, log, candidate, outline, group_checks, ownership_checks, joint=True, peers=peers
            )
        audit_axes(rows, alt[0], alt[1])
        if (not all(map(region_retry.solid, alt[0]))
                or rejected_layout.rejected(k, alt[0])
                or unary_union(alt[0]).symmetric_difference(result[-1]).area > .001):
            return result, changes, gate
    except sh.errors.GEOSException:
        return result, changes, gate
    if failures(rows):
        from engine.partition_search import verified_crossing
        if not verified_crossing(log[len(changes):], gate["checks"], rows):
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
            (0, 155, False, 31),
            (0, 106, True, 31),
            (0, 195, False, 31),
            (1, 155, False, 31),
            (3, 155, False, 31),
            (10, 155, False, 31),
            (0, 155, False, 17),
            (0, 155, False, 49),
            (8, 145, True, 17),
            (11, 106, True, 31),
        )
        for mode, reach, native_only, window, directed in (
            *((*setting, False) for setting in settings),
            *((mode, 155, False, 31, True) for mode in (0, 1, 3)),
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
                    rejected_layout=rejected_layout.rejected(k, result[0]),
                )
                recovered = final_recovery(k, result, changes, trial, peers=banks)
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
        for mode in (0, 1, 2, 3, 5, 6, 8, 9, 10):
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
                if len(failures(rows)) > (4 if mode >= 8 else 3):
                    continue
                trial = dict(
                    gate,
                    checks=rows,
                    retrieval="order",
                    projection=mode,
                    rejected_layout=rejected_layout.rejected(k, parts),
                )
                alt, log, proof = final_recovery(k, result, changes, trial, peers=banks)
                if proof["passed"]:
                    return alt, log, proof
                retries.append((result, changes, trial))
            except (ValueError, sh.errors.GEOSException):
                continue
    finally:
        lookup.reset(token)


def face_retry(k, retries):
    from engine.face_search import seek

    seen = set()
    for original, changes, gate in retries:
        key = tuple(p.wkb for p in original[0])
        if key in seen:
            continue
        seen.add(key)
        try:
            for parts in reversed(list(seek(k, original, gate["checks"], banks))):
                trial = (parts, *original[1:])
                rows = group_checks(k, trial, joint=True)
                if len(failures(rows)) > 4:
                    continue
                slots = [i for i, (a, b) in enumerate(zip(original[0], parts), 1)
                         if a.symmetric_difference(b).area > .001]
                log = changes + [dict(kind="ownership", rule="相邻墨区联合分配", strokes=slots)]
                proof = dict(gate, checks=rows, rejected_layout=rejected_layout.rejected(k, parts))
                recovered = final_recovery(k, trial, log, proof, peers=banks)
                if recovered[2]["passed"]:
                    return recovered
        except (ValueError, sh.errors.GEOSException):
            continue


def overlap_retry(k, retries):
    from engine.partition_search import coincident
    from transfer import structures
    for original, changes, gate in retries:
        if len(failures(gate["checks"])) > 5:
            continue
        try:
            for parts, i, j in coincident(original[0], gate["checks"], structures[k]):
                trial = (parts, *original[1:])
                rows = group_checks(k, trial, joint=True)
                if len(failures(rows)) > 3 or (rows[i]["reason"] and rows[j]["reason"]):
                    continue
                log = changes + [dict(kind="ownership",rule="重叠墨区分离",strokes=[i+1,j+1])]
                proof = dict(gate, checks=rows, rejected_layout=rejected_layout.rejected(k, parts))
                recovered = final_recovery(k, trial, log, proof, peers=banks)
                if recovered[2]["passed"]:
                    return recovered
        except (ValueError, sh.errors.GEOSException):
            continue


def search_regions(k, gate):
    """Retry order projections together, retaining partial improvements as proposals."""
    from shapely.errors import GEOSException

    from engine import region_retry
    from engine.draft_regions import merge
    from engine.joint_seam import solid

    def check(result, log, *, islands=True):
        rows = group_checks(k, result, joint=True)
        draft = dict(gate, checks=rows, retrieval="order", passed=False)
        if rejected_layout.rejected(k, result[0]):
            return
        draft["rejected_layout"] = False
        alt, checks = region_retry.recover(
            k,
            result,
            log,
            draft,
            outline,
            group_checks,
            ownership_checks,
            joint=True,
            peers=banks,
            allow_islands=islands,
        )
        audit_axes(checks, alt[0], alt[1])
        if (
            rejected_layout.rejected(k, alt[0])
            or unary_union(alt[0]).symmetric_difference(result[-1]).area > 0.001
        ):
            return
        ok = not failures(checks) and all(map(solid, alt[0]))
        return alt, log, dict(draft, checks=checks, passed=ok, local_recovery=True)

    pool = []
    seen = set()
    # Vary the flow window only on the last order-only search. Small
    # windows keep neighbouring edges separate, larger ones follow long rails.
    projections = [(m, 31) for m in (0, 1, 2, 3, 6, 8, 9, 10, 11)]
    projections.extend([
        (10, 17), (0, 17), (2, 47), (9, 47), (0, 63),
        (10, 47), (1, 17), (11, 63), (1, 47),
    ])
    for mode, window in projections:
        try:
            r, l = refine(k, attempt(k, mode, window=window))
            key = tuple(p.wkb for p in r[0])
            if key in seen:
                continue
            seen.add(key)
            rows = group_checks(k, r, joint=True)
            pool.append((r, l, {"checks": rows}))
        except (ValueError, GEOSException):
            continue
    partial = []
    for r, l, g in sorted(pool, key=lambda t: len(failures(t[2]["checks"]))):
        if len(failures(g["checks"])) > 9:
            break
        try:
            trial = check(r, list(l))
            if trial and trial[-1]["passed"]:
                return trial
            if trial:
                partial.append(trial)
                if any(item.get("rule") == "分离墨区按笔形重排" for item in trial[1]):
                    other = check(r, list(l), islands=False)
                    if other and other[-1]["passed"]:
                        return other
        except (ValueError, GEOSException):
            continue
    partial.sort(key=lambda t: len(failures(t[2]["checks"])))
    for r, l in merge(partial[:3] + pool):
        try:
            trial = check(r, l)
            if trial and trial[-1]["passed"]:
                return trial
        except (ValueError, GEOSException):
            continue


def spatial_recovery(k, drafts):
    """Try native row anchors and connected subdivisions only on failed drafts."""
    from engine.spatial_retry import placements, fill_missing
    from engine.joint_seam import solid

    names = [s[0] for s in seq(k)]
    seen, plans = set(), set()
    token = lookup.set("order")
    try:
        for original, changes, source in sorted(list(drafts), key=review_rank):
            broken = {i for i, p in enumerate(original[0]) if not solid(p)}
            if not broken or source.get("rejected_layout"):
                continue
            options = placements(k, original[3], original[-1], broken)
            for plan in [None, *options]:
                try:
                    if plan is None:
                        result, log = original, changes
                    else:
                        key = tuple((m["char"], m["source"], tuple(m["slots"]), str(m["bounds"])) for m in plan)
                        if key in plans or len(plans) >= 8:
                            continue
                        plans.add(key)
                        result = attempt(k, 0, dict(matches=plan, slot=-1))
                        # The parent score belongs to the unsplit group. Record
                        # the actual projected fit for each new source block.
                        for match in result[3]:
                            ids = [j-1 for j in match["slots"]]
                            prior = unary_union([result[1][i] for i in ids])
                            match["score"] = round(prior.difference(result[-1]).area / max(prior.area, 1), 4)
                            match["alignment"] = "native-rows"
                        log = [dict(kind="layout", rule="按原字横段重新定位", strokes=sorted(i+1 for i in broken))]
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
                        if (not all(map(solid, parts)) or rejected_layout.rejected(k, parts)
                                or unary_union(parts).symmetric_difference(trial[-1]).area > .001):
                            continue
                        rows = group_checks(k, trial, joint=True)
                        seam_review.audit(rows, seam_review.contact_risks(parts))
                        seam_review.audit(rows, ownership_checks(names, parts)[1])
                        proof = dict(checks=rows, passed=False, retrieval="order",
                                     spatial_retry=True, rejected_layout=False,
                                     initial=sorted(failures(rows)), trials=[])
                        extra = []
                        if candidate is not result:
                            slots = [i for i, (a, b) in enumerate(zip(result[0], parts), 1)
                                     if a.symmetric_difference(b).area > .001]
                            extra.append(dict(kind="ownership", rule="异常笔画与相邻墨区联合重分", strokes=slots))
                        revised = (trial, log + extra + repairs, proof)
                        if len(failures(rows)) <= 4:
                            revised = final_recovery(k, *revised, peers=banks)
                        if revised[2]["passed"]:
                            final = revised[0][0]
                            if not any(seam_review.contact_risks(final)) and not ownership_checks(names, final)[1]:
                                return revised
                        elif len(failures(revised[2]["checks"])) < len(failures(source["checks"])):
                            drafts.append(revised)
                except (ValueError, sh.errors.GEOSException):
                    continue
    finally:
        lookup.reset(token)


def anchored_retry(k, ink, failed=None):
    """Retry a failed stacked layout, keeping the two ink budgets separate."""
    import transfer

    from bench.strict_ids import Operand
    from engine.components import direct_slot
    from engine.spatial_retry import rail_partition

    model = catalog["models"][k]["glyph"]
    if model.get("operator") != "⿱" or model.get("order") or not outline:
        return
    ids = [i for i, a in enumerate(transfer.structures[k]) if a["path"][0] == f"{k}[0]"]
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
        for c, i in transfer.eligible(transfer.sources.get(key, ()), k, ids)
        if not catalog["models"][c]["glyph"].get("order")
        and direct_slot(
            catalog["models"], c, i, "⿱", 0, component, len(ids), len(seq(c))
        )
    ]
    if not direct:
        return
    vectors, _ = outline.classify(key, native)
    exact = [
        (c, i) for c, i in direct if outline.vectors[c][i : i + len(ids)] == vectors
    ]
    # A donor provides guides only. If a native contact changes the class,
    # do not substitute the donor's classification or mark the retry as P0.
    op = Operand(ids, unary_union(native), exact or direct, vectors, native=native)
    token = lookup.set("order")
    active = transfer.strict_operands.set([op])
    try:
        result = attempt(k, 0, anchored=op)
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
    if "竖折折钩" not in names or gate.get("rejected_layout"):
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
                not set(pair).isdisjoint(r["strokes"])
                for r in ownership_checks(names, parts)[1]
            ) or rejected_layout.rejected(k, parts):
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


def project(k, order_only=False, *, strict=False, draft_first=False, layouts_only=False):
    # Preserve the first full pass. Rank whole failed drafts for review only.
    history = []
    selected = None
    retries = []
    drafts = []
    modes = (() if order_only else ("component",)) + ("order", "trace", "spatial")
    if strict:
        from bench.strict_ids import prepare, confirmed
        import transfer
        try:
            operands = prepare(k, transfer)
        except (ValueError, sh.errors.GEOSException) as exc:
            history.append(dict(mode="p0", error=str(exc)))
            operands = []
        modes = (("p0",) if operands else ()) + ("order", "trace", "spatial")
    modes += ("regions",)
    sampled = False
    for mode in modes:
        # Save an inspectable draft before expensive alternative layouts. This
        # cannot promote a failure. Deep search can run separately on demand.
        if draft_first and selected is not None:
            break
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
            from components import detached_layout
            from transfer import structures
            groups = detached_layout(k, structures[k], catalog["models"], ink)
            if any(unary_union([parts[i] for i in ids]).symmetric_difference(region).area > .001
                   for ids, region in groups or [(range(len(parts)), ink)]):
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
    result, changes, gate = final_recovery(k, *selected)
    if not gate["passed"] and not draft_first:
        seen = set()
        for trial in retries:
            key = tuple(p.wkb for p in trial[0][0])
            if key in seen:
                continue
            seen.add(key)
            alt, log, proof = final_recovery(k, *trial, peers=banks)
            if proof.get("partial_crossing"):
                drafts.append((alt, log, proof))
            if proof["passed"]:
                result, changes, gate = alt, log, proof
                break
    # Retry a failed multi-stroke spatial layout with a complementary sample.
    # Never replace a pass or combine pieces from incompatible projections.
    if (sampled and not draft_first and not gate["passed"] and outline and banks and
            any(t["mode"] == "spatial" and len(t.get("failed", ())) >= 3 for t in history)):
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
            alt, log, proof = final_recovery(k, *trial, peers=banks)
            if proof["passed"]:
                result, changes, gate = alt, log, proof
    if not (draft_first or layouts_only) and not gate["passed"] and outline and banks:
        alternative = (
            spatial_recovery(k, drafts) or projection_retry(k, gate, retries)
            or face_retry(k, retries) or overlap_retry(k, retries) or bridge_retry(k, gate)
        )
        if alternative:
            result, changes, gate = alternative
    if not (draft_first or layouts_only) and not gate["passed"] and outline and banks:
        token = lookup.set("order")
        try:
            alternative = search_regions(k, gate)
            if alternative:
                result, changes, gate = alternative
        finally:
            lookup.reset(token)
    if not gate["passed"] and drafts:
        result, changes, gate = min(drafts, key=review_rank)
    if not gate["passed"] and not order_only and not (draft_first or layouts_only):
        from engine.spatial_retry import prefer_anchored

        try:
            anchored = anchored_retry(k, result[6], failures(gate["checks"]))
        except (ValueError, sh.errors.GEOSException) as exc:
            history.append({"mode": "anchored", "error": str(exc)})
        else:
            if anchored:
                proof = anchored[2]
                history.append(
                    {"mode": "anchored", "failed": sorted(failures(proof["checks"]))}
                )
                if prefer_anchored((result, changes, gate), anchored):
                    result, changes, gate = anchored
    result, changes, gate = fit_shoulders(k, result, changes, gate)
    gate["retrieval_trials"] = history
    final, shapes, guides, matches, edges, faces, ink = result
    outlines = [outline_path(g) for g in final]
    history_versions = rejected_layout.ledger().get(k)
    if history_versions:
        blocked = rejected_layout.conflicts(history_versions, rejected_layout.geometry(outlines))
        if blocked:
            gate.update(passed=False, rejected_layout=True, rejected_slots=blocked)
            for row in gate["checks"]:
                if row["stroke"] in blocked:
                    row["reason"] = "人工驳回轮廓未修复"
    bridges = [
        dict(points=e, source=v)
        for e, v in edges.items()
        if sum(
            g.boundary.intersection(LineString(e)).length > 1 for g in final if g.area
        )
    ]
    score = [
        round(a.intersection(b).area / (a.union(b).area or 1), 2)
        for a, b in zip(final, shapes)
    ]
    for r in gate["checks"]:
        if "limits" in r and r.get("samples", 0) >= 2:
            r["contour"] = outline.preview(k, r.get("body_name", r["name"]), r.get("body_class", r["features"]))
    detail = dict(
        changes=changes,
        outline_gate=gate,
        matches=matches,
        bridges=bridges,
        iou=score,
        faces=len(faces),
        names=[s[0] for s in seq(k)],
        parts=[len(sh.get_parts(g)) for g in final],
        guides=[g.tolist() for g in guides],
    )
    if not gate["passed"]:
        detail["review_outlines"] = outlines
    (out / "detail" / (k + ".json")).write_text(json.dumps(detail, ensure_ascii=False))
    if not gate["passed"]:
        print(k, "OUTLINE_REVIEW", sorted(failures(gate["checks"])), flush=True)
        return
    (out / "glyphs" / (k + ".json")).write_text(
        json.dumps(
            dict(char=k, strokes=outlines, medians=detail["guides"]), ensure_ascii=False
        )
    )
    print(
        k,
        len(faces),
        len(bridges),
        min(score),
        [i + 1 for i, x in enumerate(score) if x < 0.6],
        detail["parts"].count(0),
        flush=True,
    )


if __name__ == "__main__":
    strict = sys.argv[1:2] == ["--strict"]
    args = sys.argv[2:] if strict else sys.argv[1:]
    for k in args[0] if args else chars:
        try:
            project(k, strict=strict)
        except Exception:
            traceback.print_exc()
            print(k, "FAILED", flush=True)
