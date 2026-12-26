"""Warp donor geometry, recover candidate edges and triangulate the ink."""

import heapq
import math
from collections import defaultdict

import cv2 as cv
import numpy as np
import shapely as sh
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union

from songti.cut.assignment_quality import (
    assign_faces,
    audit_axes,
    contact_chord,
    resolve_contacts,
    short_contact,
)
from songti.cut.joins import seam_review
from songti.cut.joins.contacts import stem_contact
from songti.cut.joins.junctions import adjust
from songti.cut.joins.ownership import inspect as ownership_checks
from songti.cut.joins.rails import straighten
from songti.cut.joins.shoulder_contacts import restore_returns
from songti.cut.library import active_library
from songti.cut.retrieval.components import partitions
from songti.cut.retrieval.transfer import (
    lookup,
    parse,
    raster,
    run,
    seq,
    shape,
)


def attempt(
    k, mode, retry=None, *, reach=106, native_only=False, window=31, directed=False, anchored=None
):
    if mode in (8, 9, 10, 11):
        from songti.cut.retrieval.skeleton_projection import project_guides

        source = project_guides(k, 10 if mode == 11 else mode)
    else:
        source = run(k, mode, retry)
    raw, ink, nodes, target, paths, guides, matches, cuts, locks = source
    masks = [raster([p + [0, 110] for p in r]) for r in paths]
    comb = np.maximum.reduce(masks)

    def blur(im):
        return cv.GaussianBlur(im, (9, 9), 1.8)

    flow = cv.calcOpticalFlowFarneback(blur(comb), blur(target), None, 0.6, 5, window, 6, 7, 1.5, 0)

    def warp(p):
        x, y = np.clip(np.rint((p + [0, 110]) * 0.375).astype(int), 0, 383).T
        return p + flow[y, x] / 0.375

    shapes = [shape([(p, Polygon(p).buffer(0), None, None) for p in map(warp, r)]) for r in paths]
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
                tangents[tuple(v)] = np.array([-u / np.linalg.norm(u), w / np.linalg.norm(w)])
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

    for cut in () if native_only else cuts:
        a, b = warp(cut)
        if directed:
            from songti.cut.retrieval.skeleton_projection import directed_snap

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
            stem.intersection(other).area > 0.01 for _, _, other in contacts if other is not stem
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
        from songti.cut.retrieval.rail_search import trim_contact_guide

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
        from songti.cut.retrieval.components import detached_layout

        regions = detached_layout(
            k, active_library().structures[k], active_library().catalog["models"], ink
        ) or [(list(range(len(shapes))), ink)]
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
        *np.where(np.triu(sh.touches(np.array(faces)[:, None], np.array(faces)[None, :]), 1))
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
                a
                for i in idx
                for a in neighbors[i]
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
                                scores[i, t] + faces[i].intersection(merge(t)).length / 200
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
        from songti.cut.regions.native_regions import restore

        for ids, region in regions:
            native = restore([seq(k)[i][0] for i in ids], region)
            if native:
                for i, p in zip(ids, native, strict=True):
                    final[i] = p
    if mode == 5:
        # Each operand must account for exactly its own ink, including holes.
        groups = [unary_union([final[i - 1] for i in m["slots"]]) for m in matches]
        op = active_library().catalog["models"][k]["glyph"]["operator"]
        if not any(
            all(a.symmetric_difference(b).area < 0.01 for a, b in zip(groups, pair))
            for pair in partitions(ink, op)
        ):
            raise ValueError("stroke escaped its component")
    if anchored:
        for j, part in zip(anchored.ids, anchored.native, strict=True):
            final[j] = part
    return final, shapes, guides, matches, edges, faces, ink


def refine(k, result):
    final, shapes, guides, matches, edges, faces, ink = result
    changes = adjust(k, final, ink, guides)
    names = [s[0] for s in seq(k)]
    final, repairs = ownership_checks(names, final, apply=True)
    from songti.cut.joins.intersecting_stems import restore as restore_crossing_stems

    final, caps = restore_crossing_stems(final)
    repairs.extend(caps)
    # A frame stem crossing a falling stroke has overlapping ink, not an
    # exposed shoulder. Keep the seam test only for genuine shared edges.
    crossings = [r["strokes"] for r in repairs if r["rule"] == "穿撇的竖笔缺少上端"]
    changes = [c for c in changes if c["kind"] != "shoulder" or c["strokes"] not in crossings]
    changes.extend(dict(kind="ownership", **r) for r in repairs)
    return (final, shapes, guides, matches, edges, faces, ink), changes


def group_checks(k, result, *, joint=False):
    rows = active_library().outline.check(
        k, seq(k), result[0], result[3], result[2], result[6], joint=joint
    )
    return audit_axes(rows, result[0], result[1])


def outline_path(g):
    def ring(r):
        return "M " + " L ".join("%.10g %.10g" % (x, y) for x, y in list(r.coords)[:-1]) + " Z"

    return " ".join(
        ring(r)
        for part in sh.get_parts(g)
        for r in [part.exterior, *part.interiors]
        if part.area > 0
    )


def failures(checks):
    return {r["stroke"] for r in checks if r["reason"]}
