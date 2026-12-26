"""Find local layout windows delimited by necks and detached ink."""

from itertools import pairwise

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import polygonize, split, unary_union

from songti.cut.joins.joint_seam import solid
from songti.cut.library import active_library
from songti.cut.projection import raster


def neck_cells(owner, ink):
    """Candidate lobes bounded by real inward corners, including very short seams."""
    from shapely.geometry.polygon import orient

    if owner.geom_type == "MultiPolygon":
        for piece in owner.geoms:
            if solid(piece):
                yield piece, ()
        return
    if owner.geom_type != "Polygon" or len(owner.interiors) > 1:
        return
    poly = orient(owner.simplify(0.35), sign=1)
    boundary = ink.boundary

    def inward(ring):
        v = np.asarray(ring.coords)[:-1]
        u = v - np.roll(v, 1, axis=0)
        w = np.roll(u, -1, axis=0)
        turn = np.arctan2(u[:, 0] * w[:, 1] - u[:, 1] * w[:, 0], (u * w).sum(1))
        return [p for p in v[turn < -0.45] if boundary.distance(Point(p)) < 0.01]

    corners = inward(poly.exterior)
    if poly.interiors:
        # A single chord from the outer rim to a hole cannot disconnect it.
        # Pair the shortest supported joins at distinct inward corners.
        inside = inward(poly.interiors[0])
        joins = []
        for a in corners:
            for b in sorted(inside, key=lambda b: np.linalg.norm(a - b)):
                chord = LineString([a, b])
                if (
                    1 < chord.length <= 110
                    and owner.contains(chord)
                    and owner.boundary.intersection(chord).length < 0.001
                ):
                    joins.append(chord)
                    break
        for j, first in enumerate(joins):
            for second in joins[j + 1 :]:
                if first.intersects(second):
                    continue
                pair = [
                    p
                    for p in polygonize(unary_union([owner.boundary, first, second]))
                    if owner.contains(p.representative_point())
                ]
                if len(pair) == 2 and all(solid(p) and p.area >= 100 for p in pair):
                    for p in pair:
                        yield (
                            p,
                            tuple(tuple(sorted(line.coords)) for line in [first, second]),
                        )
        return
    for j, a in enumerate(corners):
        for b in corners[j + 1 :]:
            width = np.linalg.norm(a - b)
            if not 1 < width <= 110:
                continue
            chord = LineString([a, b])
            if not owner.contains(chord) or owner.boundary.intersection(chord).length > 0.001:
                continue
            pair = split(owner, chord).geoms
            if len(pair) == 2 and all(solid(p) and p.area >= 100 for p in pair):
                for p in pair:
                    yield p, (tuple(sorted((tuple(a), tuple(b)))),)


def detached_claims(parts, priors, axes, ink, missing):
    """Fit an unclaimed native island only when location and shape agree uniquely."""
    from shapely.affinity import affine_transform

    islands = {p.bounds: p for p in getattr(ink, "geoms", ()) if solid(p)}
    for i, owner in enumerate(parts):
        if owner.geom_type != "MultiPolygon" or len(owner.geoms) != 2:
            continue
        for piece in owner.geoms:
            native = islands.get(piece.bounds)
            if (
                native is None
                or not native.equals(piece)
                or piece.intersects(axes[i])
                or piece.intersection(priors[i]).area > 0.05 * piece.area
            ):
                continue
            if any(k != i and p.intersection(piece).area > 0.001 for k, p in enumerate(parts)):
                continue
            v = np.asarray(piece.bounds).reshape(2, 2)
            size = v[1] - v[0]
            for j in missing:
                if not solid(priors[j]) or axes[j].length < 20:
                    continue
                u = np.asarray(priors[j].bounds).reshape(2, 2)
                delta = (v.mean(0) - u.mean(0)) / size
                scale = size / (u[1] - u[0])
                if (
                    np.linalg.norm(delta) > 0.85
                    or min(scale) < 0.5
                    or max(scale) > 2
                    or max(scale) / min(scale) > 1.4
                ):
                    continue
                transform = [scale[0], 0, 0, scale[1], *(v[0] - scale * u[0])]
                shape = affine_transform(priors[j], transform)
                line = affine_transform(axes[j], transform)
                if (
                    shape.intersection(piece).area >= 0.75 * shape.union(piece).area
                    and line.intersection(piece).length >= 0.9 * line.length
                ):
                    yield i, j, piece, shape, line


def recover_bodies(result):
    """Reserve distinct lobes for missing slots and keep the carrier's core intact."""
    parts, priors, guides, matches, edges, faces, ink = result
    missing = [j for j, p in enumerate(parts) if p.is_empty]
    if not missing:
        return result
    axes = [LineString(g) if len(g) >= 2 else LineString() for g in guides]

    def fit(j, p):
        if axes[j].length < 20 or not solid(priors[j]) or p.area < 100:
            return 0
        cover = axes[j].intersection(p).length / axes[j].length
        overlap = priors[j].intersection(p).area
        iou = overlap / (priors[j].area + p.area - overlap)
        return cover + iou if cover >= 0.60 and iou >= 0.30 else 0

    trial = list(parts)
    priors = list(priors)
    guides = list(guides)
    claims = list(detached_claims(parts, priors, axes, ink, missing))
    for i, j, piece, shape, line in claims:
        if sum(a == i or b == j for a, b, *_ in claims) != 1:
            continue
        core = parts[i].difference(piece)
        if solid(core) and fit(i, core):
            trial[i], trial[j] = core, piece
            priors[j] = shape
            guides[j] = np.asarray(line.coords)
    groups = {}
    for j in missing:
        if not trial[j].is_empty:
            continue
        if axes[j].length < 20:
            continue
        owners = [
            i
            for i, p in enumerate(parts)
            if not p.is_empty and p.intersection(axes[j]).length >= 0.60 * axes[j].length
        ]
        if len(owners) == 1:
            groups.setdefault(owners[0], []).append(j)
    seams = dict(edges)
    cells = list(faces)
    for i, slots in groups.items():
        owner = trial[i]
        if axes[i].length < 20:
            continue
        options = {}
        for piece, edge in neck_cells(owner, ink):
            if piece.intersection(axes[i]).length > 0.15 * axes[i].length:
                continue
            scores = sorted(((fit(j, piece), j) for j in slots), reverse=True)
            score, j = scores[0]
            if not score or (len(scores) > 1 and score - scores[1][0] < 0.1):
                continue
            if any(
                k != i and p.intersection(piece).area > 0.001
                for k, p in enumerate(parts)
                if not p.is_empty
            ):
                continue
            options.setdefault(j, []).append((score, piece, edge))
        # Competing cuts at the same root must not create overlapping claims.
        picks = {}
        for j, choices in options.items():
            choices.sort(key=lambda item: -item[0])
            if len(choices) == 1 or choices[0][0] - choices[1][0] > 0.05:
                picks[j] = choices[0]
            else:
                # Nearly coincident seams describe the same lobe. Prefer its
                # narrowest neck, never resolve two genuinely different claims.
                ties = [q for q in choices if choices[0][0] - q[0] <= 0.05]
                if all(p.symmetric_difference(ties[0][1]).area < 0.04 * p.area for _, p, _ in ties):
                    picks[j] = min(ties, key=lambda q: sum(LineString(e).length for e in q[2]))
        if not picks:
            continue
        freed = unary_union([p for _, p, _ in picks.values()])
        if abs(freed.area - sum(p.area for _, p, _ in picks.values())) > 0.001:
            continue
        rest = owner.difference(freed)
        if not solid(rest) or not fit(i, rest):
            continue
        if not rest.union(freed).equals(owner):
            continue
        trial[i] = rest
        for j, (_, piece, edge) in picks.items():
            trial[j] = piece
            for segment in edge:
                seams[segment] = "native-neck"
            if edge:
                cells = [
                    q
                    for cell in cells
                    for q in (
                        split(cell, piece.boundary).geoms if cell.intersects(piece) else [cell]
                    )
                ]
    if not any(not trial[j].is_empty for j in missing):
        return result
    return trial, priors, guides, matches, seams, cells, ink


def best_window(goal, template, bounds, native, expected=None):
    """Search the normalized 128 px ink image at both donor and target scales."""
    import cv2 as cv

    size = bounds[1] - bounds[0]
    center = bounds.mean(0)
    if min(size) <= 0:
        return None
    dims = []
    for length, old in zip(native, size, strict=True):
        sizes = [
            old,
            *(length * f for f in (0.36, 0.48, 0.6, 0.72, 0.84, 0.96, 1.08)),
            *(old * f for f in (0.65, 0.85, 1.15, 1.4, 1.7)),
        ]
        dims.append(
            sorted({round(x) for x in sizes if max(7, 0.32 * old) < x <= min(127, 3.6 * old)})
        )
    best = None
    for w in dims[0]:
        for h in dims[1]:
            tmp = cv.resize(template, (w, h), interpolation=cv.INTER_AREA)
            corr = cv.matchTemplate(goal, tmp, cv.TM_CCORR_NORMED)
            for d, n in enumerate((w, h)):
                pos = np.arange(129 - n) + n / 2
                penalty = 0.06 * ((pos - center[d]) / max(38, size[d])) ** 2
                if expected is not None:
                    penalty += 0.65 * ((pos - expected[d]) / max(15, size[d])) ** 2
                corr -= penalty if d == 0 else penalty[:, None]
            _, score, _, (x, y) = cv.minMaxLoc(corr)
            score -= 0.02 * np.sum(np.log([w, h] / size) ** 2)
            option = (score, (x, y, w, h))
            if best is None or option > best:
                best = option
    return best


def layout_axes(atoms, plan, models):
    """Return ordered IDS children represented by whole, non-straddling donor groups."""
    from os.path import commonprefix

    groups = {}
    for i, m in enumerate(plan):
        path = commonprefix([atoms[j - 1]["path"] for j in m["slots"]])
        for d, token in enumerate(path):
            if "[" not in token:
                continue
            parent, index = token[:-1].rsplit("[", 1)
            op = models.get(parent, {}).get("glyph", {}).get("operator")
            if op not in ("⿰", "⿲", "⿱", "⿳") or not index.isdigit():
                continue
            key = (*path[:d], parent)
            axis = int(op in ("⿱", "⿳"))
            children = groups.setdefault((key, axis), {})
            children.setdefault(int(index), []).append(i)
    for (_, axis), children in groups.items():
        if len(children) > 1:
            yield axis, [children[n] for n in sorted(children, reverse=bool(axis))]


def preserves_order(plan, axes):
    centers = np.array([m["bounds"] for m in plan]).mean(1)
    for axis, children in axes:
        for left, right in pairwise(children):
            if max(centers[left, axis]) >= min(centers[right, axis]):
                return False
    return True


def frame_from_window(window):
    x, y, w, h = window
    return (np.array([[x + 0.25, y + 0.25], [x + w - 0.25, y + h - 0.25]]) * 8 - [0, 110]).tolist()


def joint_plans(k, result):
    """Search unclaimed ink first, then constrain nested chains to their sibling span."""
    import cv2 as cv

    from songti.cut.retrieval import transfer as t

    ink = result[-1]
    matches = result[3]
    if len(matches) < 2:
        return
    axes = list(
        layout_axes(active_library().structures[k], matches, active_library().catalog["models"])
    )
    if not axes:
        return
    target = raster(
        [
            np.asarray(r.coords) + [0, 110]
            for p in getattr(ink, "geoms", [ink])
            if p.geom_type == "Polygon"
            for r in [p.exterior, *p.interiors]
        ]
    )
    goal = cv.GaussianBlur(cv.resize(target, (128, 128), interpolation=cv.INTER_AREA), (3, 3), 0.65)
    options = {}
    for i, m in enumerate(matches):
        if m.get("anchors") or m["char"] == "骨架" or len(m["slots"]) < 3:
            continue
        bounds = (np.asarray(m["bounds"]) + [0, 110]) / 8
        _, src, template = t.donor(m["char"], m["source"] - 1, len(m["slots"]))
        args = (template, bounds, (src[1] - src[0]) / 8)
        opt = best_window(goal, *args)
        if opt and opt[0] >= 0.60:
            options[i] = (opt, args)
    if not options:
        return
    remaining = goal.copy()
    plan = [m.copy() for m in matches]
    # Suppression affects localization only. Never erase real crossing ink.
    for rank, i in enumerate(
        sorted(options, key=lambda i: (-options[i][0][0], matches[i]["slots"][0]))
    ):
        first, args = options[i]
        score, window = best_window(remaining, *args) if rank else first
        if score < 0.55:
            continue
        x, y, w, h = window
        plan[i]["bounds"] = frame_from_window(window)
        tile = cv.resize(args[0], (w, h), interpolation=cv.INTER_AREA)
        sub = remaining[y : y + h, x : x + w]
        sub[:] = cv.subtract(sub, tile)
    if preserves_order(plan, axes):
        yield plan
    # Only align a complete chain against a single sibling on the other axis.
    adjusted = [m.copy() for m in plan]
    changed = False
    for parent, branches in axes:
        if len(branches) != 2:
            continue
        for group, peer in (branches, branches[::-1]):
            if len(peer) != 1 or len(group) < 2 or not all(i in options for i in group):
                continue
            dim = 1 - parent
            order = next(
                (
                    [v[0] for v in chain]
                    for axis, chain in axes
                    if axis == dim
                    and all(len(v) == 1 for v in chain)
                    and {v[0] for v in chain} == set(group)
                ),
                None,
            )
            if not order:
                continue
            low, high = np.array(plan[peer[0]]["bounds"])[:, dim]
            size = high - low
            ext = np.array([plan[i]["bounds"] for i in group])
            if size < 160 or (
                ext[:, 0, dim].min() > low - 0.2 * size and ext[:, 1, dim].max() < high + 0.2 * size
            ):
                continue
            replacements = {}
            for n, i in enumerate(order):
                center = ext.mean(axis=(0, 1))
                center[dim] = low + size * (n + 0.5) / len(group)
                score, window = best_window(goal, *options[i][1], expected=(center + [0, 110]) / 8)
                if score < 0.55:
                    break
                replacements[i] = frame_from_window(window)
            if len(replacements) == len(group):
                for i, frame in replacements.items():
                    adjusted[i]["bounds"] = frame
                changed = True
    if changed and preserves_order(adjusted, axes):
        yield adjusted
