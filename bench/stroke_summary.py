"""Group production silhouettes only after removing covered ends."""

import base64
import json
from pathlib import Path
from functools import lru_cache
from hashlib import sha256

import cv2 as cv
import numpy as np
from shapely.geometry import LineString, Polygon
from shapely.ops import split
from engine.outlines import parse, shape
from engine import exposed_edges
from engine.contour_model import contour_form, register, fit, diagram, clip_budget, sections, horizontal_shaft, fold_anchor

SIZE = 160
PRODUCTION = {"confirmed", "reviewed", "quad"}


def cut_end(poly, line, budget=None):
    # Only span the local cross-section, never another arm of a folded stroke.
    length = line.length
    depth = min(112, max(68, length * 0.14), length * 0.24)
    for factor in (1.0, 1.15, 0.85, 1.3):
        d = min(depth, budget) * factor if budget else depth * factor
        anchor = line.interpolate(d)
        delta = min(d * 0.36, 26)
        vec = (
            np.array(line.interpolate(d + delta).coords[0])
            - line.interpolate(d - delta).coords[0]
        )
        if np.linalg.norm(vec) < 1 or not poly.contains(anchor):
            continue
        normal = np.array([-vec[1], vec[0]]) / np.linalg.norm(vec)
        a = np.array(anchor.coords[0])
        cross = poly.intersection(LineString([a - 2048 * normal, a + 2048 * normal]))
        parts = getattr(cross, "geoms", [cross])
        segment = next(
            (
                s
                for s in parts
                if s.geom_type == "LineString" and s.distance(anchor) < 1e-5
            ),
            None,
        )
        if segment is None:
            continue
        ends = np.array([segment.coords[0], segment.coords[-1]])
        knife = LineString(ends + np.array([-0.01, 0.01])[:, None] * normal)
        pieces = split(poly, knife).geoms
        if len(pieces) != 2:
            continue
        body, cap = sorted(
            pieces, key=lambda p: p.distance(line.interpolate(length * 0.5))
        )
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
    level = low + .12 * (corner[1] - low)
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
            median = (
                [(center, Y), (center, y)] if vertical else [(x, center), (X, center)]
            )
        if form in ("横直撇", "横弧撇", "类似横折", "横倾折", "横垂折", "齐横直折", "齐横弧折") and flags[0]:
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
                parts = [
                    part for part in getattr(cross, "geoms", [cross]) if part.length > 0
                ]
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


def raster(rings):
    pts = np.vstack(rings)
    low = pts.min(0)
    wh = np.ptp(pts, axis=0)
    if np.any(wh <= 0):
        raise ValueError("empty outline")
    img = np.zeros((SIZE, SIZE), np.uint8)
    cv.fillPoly(
        img,
        [np.rint((r - low) * ((SIZE - 1) * 16 / wh)).astype("int32") for r in rings],
        1,
        shift=4,
    )
    return img, wh


def svg_path(rings):
    return " ".join(
        "M " + " L ".join("%.2f %.2f" % (x, y) for x, y in r) + " Z" for r in rings
    )


def sample(path, median, flags, form=None):
    loops = parse(path)
    if any(flags):
        poly, marks = visible(shape(loops), median, flags, form)
        rings = [np.asarray(r.coords) for r in [poly.exterior, *poly.interiors]]
    else:
        rings = [a for a, *_ in loops]
        marks = []
    return rings, marks


def heatmap(freq):
    palette = np.array(
        [[250, 251, 248], [216, 235, 227], [120, 189, 167], [9, 108, 94]],
        dtype=np.uint8,
    )
    heat = palette[np.digitize(freq[::-1], [0.2, 0.5, 0.8])]
    png = cv.imencode(".png", cv.cvtColor(heat, cv.COLOR_RGB2BGR))[1]
    return base64.b64encode(png).decode("ascii")


def summarize(items, flags, paths, features=None, name=None, glyphs=None):
    form = features[0] if features else None
    # Each stroke votes once on the same grid. Minimize summed pairwise
    # symmetric difference in O(n) using the per-pixel frequency.
    votes = np.zeros((SIZE, SIZE), np.int32)
    masks = []
    sizes = []
    skipped = []
    valid = []
    records = []
    edges = []
    for k, i, p, median in items:
        try:
            rings, marks = sample(paths[p], median, flags, contour_form(name, form))
            img, wh = raster(rings)
            if form:
                poly = (
                    Polygon(rings[0], rings[1:])
                    if any(flags)
                    else shape(parse(paths[p]))
                )
                record = register(poly, form, features, name, marks)
                if glyphs is not None and marks:
                    neighbors = [shape(parse(paths[index]))
                                 for j, index in enumerate(glyphs[k]["paths"]) if j != i]
                    edges.append(exposed_edges.measure(
                        shape(parse(paths[p])), poly, marks, features, neighbors
                    ))
                records.append(record)
        except ValueError:
            skipped.append([k, i + 1])
            continue
        votes += img
        masks.append(np.packbits(img))
        sizes.append(wh)
        valid.append((k, i, p, rings, marks))
    n = len(valid)
    if not n:
        return dict(count=0, skipped=skipped)
    freq = votes / n
    ratios = np.log(np.array([w / h for w, h in sizes]))
    typical = np.median(ratios)
    delta = 1 - 2 * freq
    cost = []
    for bits, ratio in zip(masks, ratios):
        mask = np.unpackbits(bits).reshape(freq.shape)
        cost.append(
            (freq.sum() + np.sum(mask * delta)) / (mask.sum() + freq.sum())
            + 0.05 * abs(ratio - typical)
        )
    j = int(np.argmin(cost))
    k, i, p, rings, marks = valid[j]
    # Three nested probability bands; no vote exists outside the trimmed geometry.
    pts = np.vstack(rings)
    return dict(
        count=n,
        exposed=dict(
            values=edges[j][0],
            segments=edges[j][1],
            limits=exposed_edges.fit([e[0] for e in edges]),
        ) if edges else None,
        skipped=skipped,
        key=k,
        stroke=i + 1,
        path=svg_path(rings) if marks else None,
        cuts=np.round(marks, 2).tolist(),
        bounds=np.round([*pts.min(0), *sizes[j]], 2).tolist(),
        aspect=round(float(np.exp(typical)), 5),
        heat=heatmap(freq),
        measurement=records[j][1]
        if records and isinstance(records[j][1], dict)
        else None,
        contour=diagram(fit(records, form)) if len(records) > 1 else None,
    )


def fixed_references():
    result = {}
    for name, vec, refs in json.loads(
        Path(__file__).with_name("atlas_references.json").read_text()
    ):
        key = name, tuple(vec)
        if (
            key in result
            or not 1 <= len(refs) <= 5
            or len({k for k, _ in refs}) != len(refs)
            or any(i < 1 for _, i in refs)
        ):
            raise ValueError(f"invalid atlas references: {key}")
        result[key] = refs
    return result


def fingerprint(path, line):
    return sha256(json.dumps([path, line], separators=(",", ":")).encode()).hexdigest()


@lru_cache(maxsize=1)
def independent_pins():
    """A slot-level proof cannot authorize a transfer from the whole character."""
    from engine.rejected_layout import policies, reference_allowed
    root = Path(__file__).resolve().parents[1]
    rules = policies(root / "data")
    atlas = json.loads((root / "data/candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1])
    hashes = json.loads((root / "bench/atlas_reference_hashes.json").read_text())
    result = set()
    for entries in fixed_references().values():
        for k, slot in entries:
            g = atlas["glyphs"].get(k)
            if not g or k not in rules or g["src"] not in PRODUCTION:
                continue
            line = g.get("referenceLines", {}).get(str(slot-1))
            path = atlas["paths"][g["paths"][slot-1]]
            if (line and fingerprint(path, line) == hashes.get(k + str(slot))
                    and reference_allowed(rules[k], slot, path)):
                result.add((k, slot))
    return result


def references(atlas=None):
    """Move verified pins with their reviewed strokes. Preserve incumbents first."""
    if atlas is None:
        path = Path(__file__).resolve().parents[1] / "data/candidates/stroke_atlas/atlas.js"
        atlas = json.loads(path.read_text().split("=", 1)[1][:-1])
    from engine.rejected_layout import policies, reference_allowed
    rules = policies(Path(__file__).resolve().parents[1] / "data")
    pins = {}
    moved = []
    for (name, original), refs in fixed_references().items():
        for k, slot in refs:
            g = atlas["glyphs"].get(k)
            if not g or str(slot - 1) not in g.get("referenceLines", {}):
                continue
            if g.get("rejected") and (k not in rules or not reference_allowed(
                rules[k], slot, atlas["paths"][g["paths"][slot - 1]]
            )):
                continue
            vec = tuple(atlas["groups"][g["pathsGroups"][slot - 1]][3])
            if vec == original:
                pins.setdefault((name, vec), []).append([k, slot])
            else:
                moved.append(((name, vec), k, slot))
    for key, k, slot in moved:
        group = pins.setdefault(key, [])
        if len(group) < 5 and all(ref[0] != k for ref in group):
            group.append([k, slot])
    return pins


def build_summaries(atlas, previous=None):
    pins = references(atlas)
    rows = {}
    active = {
        group
        for g in atlas["glyphs"].values()
        if g["src"] in PRODUCTION
        for group in g["pathsGroups"]
    }
    for group in sorted(active):
        name, _, _, vec = atlas["groups"][group]
        flags = tuple(x == "有" for x in vec[3:])
        refs = pins.get((name, tuple(vec)), [])
        old = (previous or {}).get(str(group))
        if (old and old["references"] == refs and old["features"] == vec
                and (not refs or "exposed" in old) and old.get("version")==14):
            rows[str(group)] = old
            continue
        items = []
        for k, slot in refs:
            g = atlas["glyphs"].get(k)
            i = slot - 1
            if (
                not g
                or g["src"] not in PRODUCTION
                or i >= len(g["paths"])
                or g["pathsGroups"][i] != group
            ):
                continue
            items.append((k, i, g["paths"][i], g["referenceLines"][str(i)]))
        summary = summarize(items, flags, atlas["paths"], vec, name, atlas["glyphs"])
        used = [
            (k, i + 1, fingerprint(atlas["paths"][p], line))
            for k, i, p, line in items
            if [k, i + 1] not in summary["skipped"]
        ]
        rows[str(group)] = dict(
            name=name,
            version=14, features=vec,
            references=[[k, i] for k, i, _ in used],
            fingerprints=[h for _, _, h in used],
            **summary,
        )
    return rows
