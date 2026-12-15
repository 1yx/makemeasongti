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
from junctions import adjust
from ownership import inspect as ownership_checks
from rails import straighten
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union
from transfer import chars, out, parse, raster, run, seq, shape


def attempt(k, mode):
    raw, ink, nodes, target, paths, guides, matches, cuts = run(k, mode)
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
        if np.linalg.norm(u - v) < np.linalg.norm(a - b) * 1.9:
            add(u, v, "transfer")
    # When template blocks touch, the new seam can be absent in both donors.
    for i, p in enumerate(corners):
        for q in corners[:i]:
            if np.linalg.norm(p - q) > 106:
                continue
            if ink.boundary.distance(Point((p + q) / 2)) < 3:
                continue
            add(p, q, "junction")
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
    return final, shapes, guides, matches, edges, faces, ink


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
    if any(g.is_empty for g in result[0]):
        # An identical name sequence can span unrelated operands. Retry as
        # separate components with a narrower leading radical.
        result = attempt(k, 3)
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
    if any(g.is_empty for g in final):
        raise ValueError("unassigned stroke")

    def path(g):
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

    outlines = [path(g) for g in final]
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
    detail = dict(
        changes=changes,
        matches=matches,
        bridges=bridges,
        iou=score,
        faces=len(faces),
        names=[s[0] for s in seq(k)],
        parts=[len(sh.get_parts(g)) for g in final],
        guides=[g.tolist() for g in guides],
    )
    (out / "detail" / (k + ".json")).write_text(json.dumps(detail, ensure_ascii=False))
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
