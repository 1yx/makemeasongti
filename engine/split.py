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
from engine.subclass_match import retry_order
from engine.joint_seam import candidates as joint_candidates, frame_bridge
from engine import covered_spurs, seam_review, rejected_layout
from bench.stroke_summary import visible


def attempt(k, mode, retry=None):
    raw, ink, nodes, target, paths, guides, matches, cuts, locks = run(k, mode, retry)
    masks = [raster([p + [0, 110] for p in r]) for r in paths]
    comb = np.maximum.reduce(masks)
    blur = lambda im: cv.GaussianBlur(im, (9, 9), 1.8)
    flow = cv.calcOpticalFlowFarneback(
        blur(comb), blur(target), None, 0.6, 5, 31, 6, 7, 1.5, 0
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
    for pts, poly, lines, N in parse(raw):
        for v in N:
            i = np.argmin(np.linalg.norm(pts - v, axis=1))
            u = v - pts[i - 1]
            w = pts[(i + 1) % len(pts)] - v
            if math.atan2(u[0] * w[1] - u[1] * w[0], u @ w) > 0.21:
                corners.append(v)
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

    for cut in cuts:
        a, b = warp(cut)
        u, v = snap(a), snap(b)
        pair = locks.get(tuple(map(tuple, cut)))
        if pair is not None and not np.array_equal(pair, [u, v]):
            add(*pair, "topology")
            continue
        if np.linalg.norm(u - v) < np.linalg.norm(a - b) * 1.9:
            add(u, v, "transfer")
    # When template blocks touch, the new seam can be absent in both donors.
    contacts = []
    names = [s[0] for s in seq(k)]
    for i, p in enumerate(corners):
        for q in corners[:i]:
            if np.linalg.norm(p - q) > 106:
                continue
            # A short contact can lie within the usual boundary exclusion zone.
            if np.linalg.norm(p - q) <= 30:
                stem = stem_contact(ink, p, q, shapes, names)
                if stem is not None:
                    contacts.append((p, q, stem))
            if ink.boundary.distance(Point((p + q) / 2)) < 3:
                continue
            add(p, q, "junction")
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
    net = unary_union([ink.boundary] + [LineString(e) for e in edges])
    faces = [g for g in polygonize(net) if ink.contains(g.representative_point())]
    scores = (
        sh.area(sh.intersection(np.array(faces)[:, None], np.array(shapes)[None, :]))
        / np.array([g.area for g in faces])[:, None]
    )
    # Assign a face to both strokes when donor ink crosses.
    owner = (scores > 0.53) & (scores >= scores.max(1)[:, None] - 0.23)
    for i, f in enumerate(faces):
        if not owner[i].any():
            m = (
                scores[i].argmax()
                if scores[i].max() > 0.02
                else np.argmin(sh.distance(shapes, f.representative_point()))
            )
            owner[i, m] = True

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
    for j, g in enumerate(shapes):
        if not owner[:, j].any():
            h = (scores[:, j] * np.minimum(sh.area(faces), g.area)).argmax()
            if scores[h, j] > 0:
                owner[h, j] = True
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
                    if a not in seen:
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
            adj = [a for i in idx for a in neighbors[i] if not owner[a, j]]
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
    final = straighten(k, final, ink, guides)
    if mode == 5:
        # Each operand must account for exactly its own ink, including holes.
        groups = [unary_union([final[i - 1] for i in m["slots"]]) for m in matches]
        op = catalog["models"][k]["glyph"]["operator"]
        if not any(
            all(a.symmetric_difference(b).area < 0.01 for a, b in zip(groups, pair))
            for pair in partitions(ink, op)
        ):
            raise ValueError("stroke escaped its component")
    return final, shapes, guides, matches, edges, faces, ink


banks = load_bank()


def refine(k, result):
    final, shapes, guides, matches, edges, faces, ink = result
    changes = adjust(k, final, ink, guides)
    names = [s[0] for s in seq(k)]
    final, repairs = ownership_checks(names, final, apply=True)
    # A frame stem crossing a falling stroke has overlapping ink, not an
    # exposed shoulder. Keep the seam test only for genuine shared edges.
    crossings = [r["strokes"] for r in repairs if r["rule"] == "穿撇的竖笔缺少上端"]
    changes = [
        c for c in changes if c["kind"] != "shoulder" or c["strokes"] not in crossings
    ]
    changes.extend(dict(kind="ownership", **r) for r in repairs)
    return (final, shapes, guides, matches, edges, faces, ink), changes


def group_checks(k, result):
    return outline.check(k, seq(k), result[0], result[3], result[2], result[6])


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
        raise ValueError("unassigned stroke")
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


def solve(k):
    candidates = []
    for mode in range(3):
        try:
            result = attempt(k, mode)
        except (ValueError, sh.errors.GEOSException):
            if mode == 2 and not candidates:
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
            frame, _, rest = detached_frame(alt[6])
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
        result[6].geom_type == "MultiPolygon"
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
        result = attempt(k, 3)
        if any(g.is_empty for g in result[0]) and len(result[3]) == 1:
            result = attempt(k, 6)
            result[3][0]["alignment"] = "subspan"
    result, changes = refine(k, result)
    names = [s[0] for s in seq(k)]
    from operand_edges import lower_enclosure
    if lower_enclosure(result[6], names):
        before = failures(group_checks(k, result))
        if before.intersection(range(1,10)):
            try:
                alt, log = refine(k, attempt(k, 7))
            except ValueError:
                alt = None
            if (alt and all(p.geom_type == "Polygon" and p.is_valid and not p.is_empty
                            for p in alt[0]) and failures(group_checks(k, alt)) < before):
                result, changes = alt, log
                changes.append(dict(kind="alignment", rule="包围部件分区对位",
                                    strokes=list(range(1,10))))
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
        result, changes = recover_unassigned(k, names)
        final, shapes, guides, matches, edges, faces, ink = result

    result, changes, gate = recut(k, result, changes, gate)
    final, shapes, guides, matches, edges, faces, ink = result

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

    seam_review.audit(gate["checks"], seam_review.contact_risks(result[0]))
    if failures(gate["checks"]):
        result, gate["checks"] = reconnect(
            k, names, result, gate["checks"], changes, final_review=True
        )
    seam_review.audit(gate["checks"], ownership_checks(names, result[0])[1])
    gate["rejected_layout"] = rejected_layout.rejected(k, result[0])
    gate["passed"] = not gate["rejected_layout"] and not failures(gate["checks"])
    return result, changes, gate


def project(k, order_only=False):
    # Retrieval retries run independently. Keep the original cut unless every
    # stroke passes on the replacement. No partially successful patchwork.
    history = []
    selected = None
    modes = (() if order_only else ("component",)) + ("order", "trace", "spatial")
    for mode in modes:
        token = lookup.set(mode)
        try:
            candidate = solve(k)
        except (ValueError, sh.errors.GEOSException) as exc:
            history.append(dict(mode=mode, error=str(exc)))
            if selected is None and mode == modes[-1]:
                raise
            continue
        finally:
            lookup.reset(token)
        check = candidate[2]
        history.append(dict(mode=mode, failed=sorted(failures(check["checks"]))))
        if selected is None or check["passed"]:
            selected = candidate
            check["retrieval"] = mode
        if check["passed"]:
            if mode == "component" and seam_review.weak_span(candidate[0]):
                history[-1]["weak_span"] = True
                continue
            break
    result, changes, gate = selected
    gate["retrieval_trials"] = history
    final, shapes, guides, matches, edges, faces, ink = result
    outlines = [outline_path(g) for g in final]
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
            r["contour"] = outline.preview(k, r["name"], r.get("body_class", r["features"]))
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
    for k in sys.argv[1] if len(sys.argv) > 1 else chars:
        try:
            project(k)
        except Exception:
            traceback.print_exc()
            print(k, "FAILED", flush=True)
