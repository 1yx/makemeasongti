"""Warp donors, polygonize interior edges, and assign faces to ordered strokes."""

import heapq
import json
import math
import sys
import traceback
from collections import defaultdict

import cv2 as cv
import numpy as np
import shapely as sh
from assignment import isolated_swaps
from components import partitions
from contacts import stem_contact
from edge_retry import edge_failures
from junctions import adjust
from ownership import inspect as ownership_checks
from rails import straighten
from pie_rules import crossing_repairs
from shape_guard import inspect_shapes, load_bank
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union
from transfer import (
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
    final, repairs = ownership_checks([s[0] for s in seq(k)], final, apply=True)
    # A frame stem crossing a falling stroke has overlapping ink, not an
    # exposed shoulder. Keep the seam test only for genuine shared edges.
    crossings = [r["strokes"] for r in repairs if r["rule"] == "穿撇的竖笔缺少上端"]
    changes = [
        c for c in changes if c["kind"] != "shoulder" or c["strokes"] not in crossings
    ]
    changes.extend(dict(kind="ownership", **r) for r in repairs)
    return (final, shapes, guides, matches, edges, faces, ink), changes


def group_checks(k, result):
    return outline.check(k, seq(k), result[0], result[3], result[2])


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
            if gain < 0.20 or max(after) > 0.35:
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
    # Try a local repair only when a single falling edge prevents approval.
    if not prior and len(initial) == 1:
        i = initial[0] - 1
        if names[i] == "撇" and checks[i]["reason"] in ("左缘转角异常", "右缘转角异常"):
            for j, bar in enumerate(result[0]):
                if names[j] != "横" or not bar.intersects(result[0][i]):
                    continue
                for new in crossing_repairs(result[0][i], bar):
                    parts = list(result[0])
                    parts[i] = new
                    alt = (parts, *result[1:])
                    if (
                        unary_union(parts)
                        .symmetric_difference(unary_union(result[0]))
                        .area
                        > 0.001
                    ):
                        continue
                    after = group_checks(k, alt)
                    if not failures(after) and not ownership_checks(names, parts)[1]:
                        result, checks = alt, after
                        changes.append(
                            dict(
                                kind="ownership",
                                rule="撇缘交叉尖刺",
                                strokes=[i + 1, j + 1],
                            )
                        )
                        break
                if not failures(checks):
                    break
    trials = prior["trials"] if prior else []
    attempted = {(t["stroke"], t["candidate_class"]) for t in trials}
    while failures(checks) and len(trials) < 10:
        bad = failures(checks)
        adopted = False
        for slot in sorted(bad):
            m = next(m for m in result[3] if slot in m["slots"])
            for label, pool in alternatives(k, m, slot):
                if (slot, label) in attempted or len(trials) >= 10:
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
            if adopted:
                break
        if not adopted:
            break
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


def project(k):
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
            if (
                all(p.geom_type == "Polygon" and not p.is_empty for p in alt[0])
                and min(
                    a.intersection(b).area / (a.union(b).area or 1)
                    for a, b in zip(alt[0][:3], alt[1][:3])
                )
                > 0.95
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
        if "limits" in r:
            r["contour"] = outline.preview(k, r["name"], r["features"])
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
