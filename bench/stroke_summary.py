"""Group production silhouettes only after removing covered ends."""

import base64
import json
from collections import defaultdict

import cv2 as cv
import numpy as np
from shapely.geometry import LineString
from shapely.ops import split
from engine.outlines import parse, shape

SIZE = 160
PRODUCTION = {"confirmed", "reviewed", "pi", "quad"}


def cut_end(poly, line):
    # Only span the local cross-section, never another arm of a folded stroke.
    length = line.length
    depth = min(112, max(68, length * 0.14), length * 0.24)
    for factor in (1.0, 1.15, 0.85, 1.3):
        d = depth * factor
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


def visible(poly, median, flags):
    marks = []
    if any(flags):
        line = LineString(median)
        for covered, direction in zip(flags, (line, line.reverse()), strict=True):
            if covered:
                poly, ends = cut_end(poly, direction)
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


def sample(path, median, flags):
    loops = parse(path)
    if any(flags):
        poly, marks = visible(shape(loops), median, flags)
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


def summarize(items, flags, paths):
    # Each stroke votes once on the same grid. Minimize summed pairwise
    # symmetric difference in O(n) using the per-pixel frequency.
    votes = np.zeros((SIZE, SIZE), np.int32)
    masks = []
    sizes = []
    skipped = []
    valid = []
    for k, i, p, median in items:
        try:
            rings, marks = sample(paths[p], median, flags)
            img, wh = raster(rings)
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
        skipped=skipped,
        key=k,
        stroke=i + 1,
        path=svg_path(rings) if marks else None,
        cuts=np.round(marks, 2).tolist(),
        bounds=np.round([*pts.min(0), *sizes[j]], 2).tolist(),
        aspect=round(float(np.exp(typical)), 5),
        heat=heatmap(freq),
    )


def build_summaries(out, source):
    atlas = json.loads(
        (out / "atlas.js").read_text().removeprefix("const ATLAS=").removesuffix(";")
    )
    buckets = defaultdict(list)
    for k, g in atlas["glyphs"].items():
        if g["src"] not in PRODUCTION:
            continue
        for i, (p, group, line) in enumerate(
            zip(g["paths"], g["pathsGroups"], source[k]["pathsLines"], strict=True)
        ):
            buckets[group].append((k, i, p, line))
    rows = {}
    for group, items in buckets.items():
        name, _, _, vec = atlas["groups"][group]
        flags = tuple(x == "有" for x in vec[3:])
        rows[group] = dict(
            name=name, features=vec, **summarize(items, flags, atlas["paths"])
        )
    print(
        "summaries",
        len(rows),
        "used",
        sum(r["count"] for r in rows.values()),
        "skipped",
        sum(len(r["skipped"]) for r in rows.values()),
        "empty",
        sum(not r["count"] for r in rows.values()),
    )
    (out / "summaries.js").write_text(
        "const SUMMARIES="
        + json.dumps(rows, ensure_ascii=False, separators=(",", ":"))
        + ";"
    )
