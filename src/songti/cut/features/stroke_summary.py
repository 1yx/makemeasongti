"""Group production silhouettes only after removing covered ends."""

import numpy as np
from shapely.geometry import LineString
from shapely.ops import split

from songti.cut.features.contour_model import clip_budget, fold_anchor, horizontal_shaft, sections


def cut_end(poly, line, budget=None):
    # Only span the local cross-section, never another arm of a folded stroke.
    length = line.length
    depth = min(112, max(68, length * 0.14), length * 0.24)
    for factor in (1.0, 1.15, 0.85, 1.3):
        d = min(depth, budget) * factor if budget else depth * factor
        anchor = line.interpolate(d)
        delta = min(d * 0.36, 26)
        vec = (
            np.array(line.interpolate(d + delta).coords[0]) - line.interpolate(d - delta).coords[0]
        )
        if np.linalg.norm(vec) < 1 or not poly.contains(anchor):
            continue
        normal = np.array([-vec[1], vec[0]]) / np.linalg.norm(vec)
        a = np.array(anchor.coords[0])
        cross = poly.intersection(LineString([a - 2048 * normal, a + 2048 * normal]))
        parts = getattr(cross, "geoms", [cross])
        segment = next(
            (s for s in parts if s.geom_type == "LineString" and s.distance(anchor) < 1e-5),
            None,
        )
        if segment is None:
            continue
        ends = np.array([segment.coords[0], segment.coords[-1]])
        knife = LineString(ends + np.array([-0.01, 0.01])[:, None] * normal)
        pieces = split(poly, knife).geoms
        if len(pieces) != 2:
            continue
        body, cap = sorted(pieces, key=lambda p: p.distance(line.interpolate(length * 0.5)))
        if (
            body.distance(line.interpolate(d + delta)) > 1e-4
            or cap.distance(line.interpolate(d - delta)) > 1e-4
        ):
            continue
        return body, ends
    raise ValueError("cannot isolate covered end")


def inclined_fold_tail(poly):
    """Clip only the terminal 12% of the drop below the inner corner."""
    left, low, right, _ = poly.bounds
    corner, _ = fold_anchor(np.asarray(poly.exterior.coords))
    level = low + 0.12 * (corner[1] - low)
    # The transferred guide can leave the ink or turn into the adjacent bar.
    # Require one continuous cross section and keep the side with the fold.
    knife = LineString([(left - 1, level), (right + 1, level)])
    span = poly.intersection(knife)
    if span.geom_type != "LineString" or span.length <= 0:
        raise ValueError("ambiguous inclined fold tail")
    parts = split(poly, knife).geoms
    if len(parts) != 2:
        raise ValueError("cannot isolate inclined fold tail")
    return max(parts, key=lambda p: p.bounds[3]), np.asarray([span.coords[0], span.coords[-1]])


def visible(poly, median, flags, form=None):
    if form == "横倾折" and flags[1]:
        # Measure the drop before trimming a covered start. Keep cuts in
        # writing order for visible_arcs and exposed_edges.
        body, tail = inclined_fold_tail(poly)
        body, marks = visible(body, median, (flags[0], False), form)
        return body, marks + [tail]
    marks = []
    if any(flags):
        if form in ("垂竖", "变宽垂竖", "齐横"):
            x, y, X, Y = poly.bounds
            # Transferred guides can double back near a covered end.
            # For axis-aligned stems measure the axis on the actual cut.
            vertical = form in ("垂竖", "变宽垂竖")
            lo, hi = (y, Y) if vertical else (x, X)
            center = sections(
                np.asarray(poly.exterior.coords),
                int(vertical),
                np.linspace(lo + 0.35 * (hi - lo), lo + 0.6 * (hi - lo), 15),
            ).mean()
            flat = horizontal_shaft(np.asarray(poly.exterior.coords)[:-1]) if not vertical else None
            if flat:
                center = flat[2].mean()
                if flags[0] and not flags[1]:
                    # Stop the head cut before the triangular serif begins.
                    X = flat[1]
            median = [(center, Y), (center, y)] if vertical else [(x, center), (X, center)]
        if (
            form in ("横直撇", "横弧撇", "类似横折", "横倾折", "横垂折", "齐横直折", "齐横弧折")
            and flags[0]
        ):
            # Anchor the cut in the actual horizontal arm. A transferred
            # guide may turn towards a different component before this cut.
            p = np.asarray(poly.simplify(1).exterior.coords)
            delta = np.diff(p, axis=0)
            low = poly.bounds[1]
            high = poly.bounds[3]
            ok = (abs(delta[:, 1]) < 1) & (p[:-1, 1] > high - (high - low) * 0.5)
            spans = sorted(np.flatnonzero(ok), key=lambda i: -abs(delta[i, 0]))
            if len(spans) >= 2:
                a, b = spans[:2]
                level = (p[a, 1] + p[b, 1]) / 2
                x, X = poly.bounds[::2]
                cross = poly.intersection(LineString([(x - 1, level), (X + 1, level)]))
                parts = [part for part in getattr(cross, "geoms", [cross]) if part.length > 0]
                if parts:
                    seg = max(parts, key=lambda part: part.length)
                    start, _, stop, _ = seg.bounds
                    if stop - start > 45:
                        # A local line ensures the body, not the cap, is retained.
                        poly, ends = cut_end(
                            poly,
                            LineString([(start, level), (stop, level)]),
                            0.22 * (stop - start),
                        )
                        marks.append(ends)
                        flags = (False, flags[1])
        line = LineString(median)
        for covered, direction, budget in zip(
            flags, (line, line.reverse()), clip_budget(poly, form), strict=True
        ):
            if covered:
                poly, ends = cut_end(poly, direction, budget)
                marks.append(ends)
    return poly, marks


def svg_path(rings):
    return " ".join("M " + " L ".join("%.2f %.2f" % (x, y) for x, y in r) + " Z" for r in rings)
