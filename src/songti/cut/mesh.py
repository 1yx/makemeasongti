"""Warp donor geometry, recover seams and polygonize the ink."""

import math

import cv2 as cv
import numpy as np
import shapely as sh
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union

from songti.cut.assignment_quality import (
    assign_faces,
    audit_axes,
    contact_chord,
    continuation,
    resolve_contacts,
    short_contact,
)
from songti.cut.face_graph import FaceGraph
from songti.cut.joins import seam_review
from songti.cut.joins.contacts import stem_contact
from songti.cut.joins.junctions import adjust
from songti.cut.joins.ownership import inspect as ownership_checks
from songti.cut.joins.rails import straighten
from songti.cut.joins.shoulder_contacts import restore_returns
from songti.cut.joins.stepped_caps import stepped_caps
from songti.cut.library import active_library
from songti.cut.projection import ProjectionMode as Mode
from songti.cut.projection import raster
from songti.cut.retrieval.components import partitions
from songti.cut.retrieval.donor_projection import project_donors
from songti.cut.retrieval.transfer import lookup, seq
from songti.geometry import shape


def attempt(
    k,
    mode,
    retry=None,
    *,
    reach=106,
    native_only=False,
    window=31,
    directed=False,
    anchored=None,
    mass_groups=None,
):
    """Project a single layout, partition the original ink, and return a proposed cut."""
    mode = Mode(mode)
    if mode.uses_guides:
        from songti.cut.retrieval.skeleton_projection import project_guides

        source = project_guides(k, Mode.MASS if mode == Mode.SHARED_MASS else mode)
    else:
        source = project_donors(k, mode, retry)
    if mass_groups:
        from songti.cut.retrieval.islands import align_islands

        source = align_islands(source, mass_groups)
    native = active_library().ink(k)
    names = [s[0] for s in seq(k)]
    shapes, guides, warp = _register(source, native.mask, window)
    corners, tangents = inward_corners(native.loops)
    edges, seams = _seams(
        native,
        source,
        names,
        shapes,
        corners,
        tangents,
        warp,
        reach=reach,
        native_only=native_only,
        directed=directed,
    )
    if anchored:
        _anchor_edges(anchored, native.shape, edges, guides)
    regions = _regions(k, native.shape, len(shapes))
    _drop_crossing_diagonals(
        native.shape, edges, seams, tangents, shapes, guides, mode, regions, anchored
    )
    faces, final = _partition(native.shape, edges, shapes, mode, regions, anchored)
    locked = anchored.ids if anchored else ()
    resolve_contacts(final, [s for s in seams if s in edges], locked=locked)
    restore_returns(final, names, native.loops, tangents, edges, native.shape, locked)
    final = straighten(k, final, native.shape, guides)
    _constrain(k, final, native.shape, source.matches, mode, regions, anchored)
    return final, shapes, guides, source.matches, edges, faces, native.shape


def _register(source, target, window):
    """Fit the same optical flow to contours, guides and proposed seams."""
    paths, guides = source.paths, source.guides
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
    return shapes, guides, warp


def inward_corners(loops):
    # Match the projected seam to concave vertices of the actual outline.
    corners = []
    tangents = {}
    for pts, _, _, vertices in loops:
        for v in vertices:
            i = np.argmin(np.linalg.norm(pts - v, axis=1))
            u = v - pts[i - 1]
            w = pts[(i + 1) % len(pts)] - v
            if math.atan2(u[0] * w[1] - u[1] * w[0], u @ w) > 0.21:
                corners.append(v)
                tangents[tuple(v)] = np.array([-u / np.linalg.norm(u), w / np.linalg.norm(w)])
    return np.array(corners), tangents


def _seams(native, source, names, shapes, corners, tangents, warp, *, reach, native_only, directed):
    """Snap donor seams first. Complete the graph with contacts from the native ink."""
    ink, nodes = native.shape, native.nodes
    cuts, locks = source.cuts, source.locks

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

    def add(a, b, kind):
        if np.linalg.norm(b - a) < 4 or not interior(a, b):
            return
        key = tuple(sorted([tuple(a), tuple(b)]))
        if key not in edges:
            edges[key] = kind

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
    seams = _local_contacts(ink, corners, tangents, shapes, names, reach, edges, add)
    return edges, seams


def _local_contacts(ink, corners, tangents, shapes, names, reach, edges, add):
    # When template blocks touch, the new seam can be absent in both donors.
    contacts = []
    seams = []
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
    return seams


def _anchor_edges(anchored, ink, edges, guides):
    # A traced operand partitions ink, not just the transfer bounding box.
    # Add its actual contact chords before assigning faces to either side.
    from songti.cut.retrieval.rail_search import trim_contact_guide

    remainder = ink.difference(anchored.region)
    for index, part in enumerate(anchored.native):
        j = anchored.ids[index]
        guides[j] = trim_contact_guide(guides[j], part, remainder)
        for other in [*anchored.native[:index], remainder]:
            for seam in seam_review.shared_edges(part, other):
                for a, b in zip(seam.coords, list(seam.coords)[1:]):
                    edges[tuple(sorted((a, b)))] = "native-contact"


def _extended_rail(ink, sides, aligned, edges, tangents, cell):
    """Continue a straight edge hidden behind two adjacent strokes."""
    missing = sides - aligned
    if len(missing) != 1:
        return
    side = missing.pop()
    if edges[side] != "junction":
        return

    # One of the two nearest corners can belong to a third arm. Look one
    # chord farther for an uninterrupted continuation parallel to the far rail.
    corners = set(cell.exterior.coords)
    a, b = sorted(corners.difference(side))
    axis = np.subtract(b, a)
    for start, joint in (side, side[::-1]):
        for link in edges:
            if joint not in link:
                continue
            end = link[0] if link[1] == joint else link[1]
            if end in corners or end not in tangents:
                continue
            dx, dy = np.subtract(end, start)
            if abs(dx * axis[1] - dy * axis[0]) > 1e-6:
                continue
            if continuation(np.asarray(start), np.asarray(end), tangents) < 1 - 1e-6:
                continue
            rail = LineString([start, end])
            if rail.relate_pattern(ink, "1FF******") and rail.relate_pattern(cell, "T********"):
                return rail


def _shared_crossing(cell, shapes, guides, mode, regions=None, anchored=None, *, enclosed=False):
    """Check two traversals, accounting for distortion of the transferred guides."""
    coverage = sh.area(sh.intersection(shapes, cell)) / cell.area
    owners = np.flatnonzero(coverage > 0.5)
    if len(owners) != 2 or any(len(guides[i]) < 2 for i in owners):
        return False
    scores = coverage[None, :]
    _restrict(scores, [cell], regions, anchored)
    if np.any(scores[0, owners] < 0):
        return False
    assigned = assign_faces([cell], shapes, scores, mode)[0]
    shared = np.array_equal(np.flatnonzero(assigned), owners)
    if not shared and not enclosed:
        return False

    # A guide may graze a third side. Test both possible pairs of opposite sides.
    q = np.asarray(cell.exterior.coords)
    sides = sh.linestrings(np.stack((q[:-1], q[1:]), axis=1))
    lines = [LineString(guides[i]) for i in owners]
    hits = sh.crosses(lines, sides[:, None])
    spans = hits[:2] & hits[2:]
    if shared and ((spans[0, 0] and spans[1, 1]) or (spans[0, 1] and spans[1, 0])):
        return True

    # Four native continuations also constrain a crossing when one warped
    # guide clips a corner. Both guides must pass through distinct sides and
    # at least one must span the cell. A pen end cannot establish a crossing.
    if not enclosed or not spans.any() or np.any(hits.sum(axis=0) < 2):
        return False
    if hits.any(axis=1).sum() < 3 or any(cell.intersects(line.boundary) for line in lines):
        return False
    # A straight band of constant width can survive an offset projection.
    # Its two native rails support keeping the whole face for graph assembly.
    if shared:
        return True
    dx, dy = np.diff(q, axis=0).T
    return np.any(abs(dx[:2] * dy[2:] - dy[:2] * dx[2:]) < 1e-6)


def _drop_crossing_diagonals(
    ink, edges, seams, tangents, shapes, guides, mode, regions=None, anchored=None
):
    """Keep a simple crossing in one piece before assigning any ink."""
    aligned = set(seams)
    loose = {e for e, kind in edges.items() if kind == "junction" and e not in aligned}
    if len(loose) < 2:
        return

    keys = list(edges)
    lines = sh.linestrings(keys)
    index = sh.STRtree(lines)
    remove, extend = set(), set()
    for i, j in zip(*index.query(lines, predicate="crosses"), strict=True):
        if i >= j or keys[i] not in loose or keys[j] not in loose:
            continue
        # The endpoints of intersecting chords alternate around a convex cell.
        a, c = keys[i]
        b, d = keys[j]
        sides = {tuple(sorted((p, q))) for p in (a, c) for q in (b, d)}
        # Native contacts must support both directions. Two opposite
        # contacts alone can be the edges of a single uninterrupted bar.
        contacts = sides & aligned
        if not sides <= edges.keys() or len(contacts) < 2:
            continue
        if len(contacts) == 2 and not set.intersection(*(set(side) for side in contacts)):
            continue
        cell = Polygon([a, b, c, d])
        if not ink.covers(cell) or ink.boundary.intersection(cell).length > 0:
            continue
        # Preserve any other internal boundary, including anchored components.
        if any(
            k != i and k != j and lines[k].relate_pattern(cell, "T********")
            for k in index.query(cell)
        ):
            continue
        rail = _extended_rail(ink, sides, aligned, edges, tangents, cell)
        # Keep all four sides. Removing even an oblique side could join an
        # outside stroke to this cell. Never split a neighbouring seam either.
        if rail is not None and not index.query(rail.difference(cell), predicate="crosses").size:
            extend.add(tuple(sorted(rail.coords)))
        elif not _shared_crossing(
            cell, shapes, guides, mode, regions, anchored, enclosed=len(contacts) == 4
        ):
            continue
        remove.update((keys[i], keys[j]))
    for edge in remove:
        del edges[edge]
    for edge in sorted(extend):
        edges.setdefault(edge, "junction")


def _regions(k, ink, count):
    if lookup.get() != "regions":
        return None
    from songti.cut.retrieval.components import detached_layout

    lib = active_library()
    return detached_layout(k, lib.structures[k], lib.catalog["models"], ink) or [
        (list(range(count)), ink)
    ]


def _restrict(scores, faces, regions, anchored):
    """Apply the same component boundaries to a trial cell and the final mesh."""
    if regions:
        allowed = np.zeros_like(scores, dtype=bool)
        for ids, region in regions:
            allowed[:, ids] = sh.contains(region, sh.point_on_surface(faces))[:, None]
        scores[~allowed] = -1
    if anchored:
        inside = sh.contains(anchored.region, sh.point_on_surface(faces))
        upper = np.isin(np.arange(scores.shape[1]), anchored.ids)
        scores[inside[:, None] != upper[None, :]] = -1


def _partition(ink, edges, shapes, mode, regions, anchored):
    """Intersect each face with each warped stroke, enforcing known region boundaries."""
    net = unary_union([ink.boundary] + [LineString(e) for e in edges])
    faces = [g for g in polygonize(net) if ink.contains(g.representative_point())]
    scores = (
        sh.area(sh.intersection(np.array(faces)[:, None], np.array(shapes)[None, :]))
        / np.array([g.area for g in faces])[:, None]
    )
    _restrict(scores, faces, regions, anchored)
    owner = assign_faces(faces, shapes, scores, mode)
    graph = FaceGraph(faces, owner, scores, anchored=anchored is not None)
    return faces, graph.assemble()


def _constrain(k, final, ink, matches, mode, regions, anchored):
    """Restore isolated native components and check paired ink budgets in place."""
    if regions:
        from songti.cut.regions.native_regions import restore

        for ids, region in regions:
            native = restore([seq(k)[i][0] for i in ids], region)
            if native:
                for i, p in zip(ids, native, strict=True):
                    final[i] = p
    if mode == Mode.PARTITION:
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


def refine(k, result):
    final, shapes, guides, matches, edges, faces, ink = result
    names = [s[0] for s in seq(k)]
    changes = adjust(names, final, guides, active_library().ink(k).loops)
    final, repairs = ownership_checks(names, final, apply=True)
    from songti.cut.joins.intersecting_stems import restore as restore_crossing_stems

    final, caps = restore_crossing_stems(final)
    repairs.extend(caps)
    for cap in stepped_caps(final, ink):
        final[cap.stem] = cap.outline
        repairs.append(cap.note())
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
