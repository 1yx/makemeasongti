"""Read-only body bridge study on the horizontal edge archive."""

import itertools
import json
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from shapely import get_parts, intersection, line_merge
from shapely.geometry import LineString, Point
from shapely.ops import substring

from bench.short_horizontal import arc_fit, distribution
from engine.admission import read
from engine.outlines import parse, shape

FONT = Path("build/gsc_overlap7917/extended/data/font-inputs")
GRID = 0.0001  # The published contours have four decimal places.


def shared(rail, neighbors):
    """Return disjoint internal common boundaries, ordered from left to right."""
    spans = []
    for number, poly in neighbors:
        if rail.distance(poly) > GRID:
            continue
        hit = intersection(rail, poly.boundary, grid_size=GRID)
        for part in get_parts(line_merge(hit)):
            if part.length < 0.15:
                continue
            a, b = sorted(
                rail.project(Point(end)) for end in (part.coords[0], part.coords[-1])
            )
            if b - a < 0.15:
                continue
            spans.append((a, b, number))
    return sorted(spans)


def turn(a, b):
    theta = np.arctan2(a[0] * b[1] - a[1] * b[0], a @ b)
    return round(float(abs(np.degrees(theta))), 5)


def piece(line, a, b):
    p = np.asarray(substring(line, a, b).coords)
    # Projected endpoints from grid-snapped intersections can repeat a node.
    return p[np.r_[True, np.linalg.norm(np.diff(p, axis=0), axis=1) > GRID * 2]]


def profile(p):
    v = p[-1] - p[0]
    L = float(np.linalg.norm(v))
    dev = float(abs((p - p[0]) @ np.array([-v[1], v[0]])).max() / L)
    straight = dev <= 2 * GRID
    bow = error = None
    if straight:
        bow = error = 0.0
    elif len(p) >= 4:
        _, err, h, _ = arc_fit(p)
        bow = abs(h) / L
        error = err / L
    return {
        "path": p.round(4).tolist(),
        "length": round(L, 4),
        "bow": bow,
        "error": error,
        "straight": straight,
        "forward": bool((np.diff(p, axis=0) @ v >= 0).all()),
    }


def flank(side, native, left):
    """Stop at the first interruption of the original glyph boundary."""
    if native is None:
        return side, False
    line = LineString(side)
    hit = intersection(line, native, grid_size=GRID)
    for span in get_parts(line_merge(hit)):
        if span.length < 0.15:
            continue
        lo, hi = sorted(
            line.project(Point(point)) for point in (span.coords[0], span.coords[-1])
        )
        if (left and line.length - hi < GRID * 2) or (not left and lo < GRID * 2):
            return piece(line, lo, hi), True
    return side, False


def tangent(p):
    """Outgoing tangent. Recover the endpoint derivative of a uniformly
    subdivided quadratic; use the adjacent chord for short or uneven data."""
    step = p[1] - p[0]
    if len(p) >= 25:
        d = np.diff(p[:25], axis=0)
        if np.max(abs(np.diff(d, n=2, axis=0))) < 0.001:
            v = np.polyfit(np.arange(25), p[:25], 2)[1]
            if np.linalg.norm(v) > 0.001:
                return v
    return step


def body_bridges(points, neighbors, native, upper):
    p = np.asarray(points)
    rail = LineString(p if p[0, 0] < p[-1, 0] else p[::-1])
    spans = shared(rail, neighbors)
    rows = []
    for j, (a, b, num) in enumerate(spans):
        prev = spans[j - 1][1] if j else 0.0
        after = spans[j + 1][0] if j + 1 < len(spans) else rail.length
        if a - prev < 0.15 or after - b < 0.15:
            continue
        left, bridge, right = [
            piece(rail, u, v) for u, v in [(prev, a), (a, b), (b, after)]
        ]
        if min(map(len, (left, bridge, right))) < 2:
            continue
        mid = rail.interpolate((a + b) / 2)
        outward = Point(mid.x, mid.y + (0.01 if upper else -0.01))
        if not any(n == num and poly.contains(outward) for n, poly in neighbors):
            continue
        # Keep unknown evidence explicit. Neither the shared span itself
        # nor the exposed sides are inferred from five-dimensional labels.
        left, lok = flank(left, native, True)
        right, rok = flank(right, native, False)
        verified = [lok, rok]
        rows.append(
            {
                "upper": upper,
                "neighbor": num,
                "native": verified,
                "left": profile(left),
                "right": profile(right),
                "bridge": profile(bridge),
                "angles": [
                    turn(-tangent(left[::-1]), bridge[1] - bridge[0]),
                    turn(bridge[-1] - bridge[-2], tangent(right)),
                ],
            }
        )
    return rows


def measure_batch(args):
    root, number, items = args
    records = read(root / f"{number}.json")
    out = {}
    for char, rows in itertools.groupby(
        zip(items, records, strict=True), key=lambda x: x[0][0].split("-")[0]
    ):
        glyph = None
        native = None
        for (key, form), r in rows:
            if len(r["parts"]) < 3:
                continue
            i = int(key.split("-")[1])
            if glyph is None:
                glyph = [(j, shape(parse(path))) for j, path in enumerate(r["ink"], 1)]
            others = [(j, g) for j, g in glyph if j != i]
            for index in (0, r["lower"]):
                p = r.get("rawRails", {}).get(str(index), r["parts"][index])
                rail = LineString(p)
                candidates = [
                    (j, g)
                    for j, g in others
                    if rail.distance(g) < GRID
                    and intersection(rail, g.boundary, grid_size=GRID).length > 0.1
                ]
                if not candidates:
                    continue
                if native is None:
                    file = FONT / f"{ord(char):x}.json"
                    if not file.exists():
                        file = Path("data/font-inputs") / file.name
                    if file.exists():
                        native = shape(parse(read(file)["path"])).boundary
                for row in body_bridges(p, candidates, native, index == 0):
                    if str(index) in r.get("rawRails", {}):
                        row["fontBugRail"] = True
                    row.update(index=index, form=form)
                    out.setdefault(key, []).append(row)
    return out


def gather(root, index):
    ids = sorted(
        (i, k, g["features"][0]) for g in index["groups"] for k, i, _ in g["items"]
    )
    items = [(k, f) for _, k, f in ids]
    batch = index["batch"]
    chunks = [
        (root, j // batch, items[j : j + batch]) for j in range(0, len(items), batch)
    ]
    results = {}
    with ProcessPoolExecutor(max_workers=5) as pool:
        for r in pool.map(measure_batch, chunks):
            results.update(r)
    return results


def grade(results, excluded):
    """Empirical outer fences per basic form and rail. Hold out the whole target glyph."""
    groups = defaultdict(list)
    for key, rows in results.items():
        for r in rows:
            if (
                key not in excluded
                and not r.get("fontBugRail")
                and all(r["native"])
                and r["bridge"]["straight"]
            ):
                groups[r["form"], r["upper"]].append((key[0], r))
    for (form, upper), rows in groups.items():
        chars = np.array([ord(c) for c, _ in rows])
        angles = np.array([r["angles"] for _, r in rows])
        curves = [
            (ord(c), r[side])
            for c, r in rows
            for side in ("left", "right")
            if not r[side]["straight"]
            and r[side]["bow"] is not None
            and r[side]["forward"]
        ]
        other_count = len(set(chars))
        cache = {}
        for char, row in rows:
            if char in cache:
                continue
            keep = chars != ord(char)
            pool = [x for c, x in curves if c != ord(char)]
            limits = {
                "pairs": int(keep.sum()),
                "arcs": len(pool),
                "angle": None,
                "bow": None,
                "error": None,
            }
            if other_count - 1 >= 20:
                stats = distribution(angles[keep].ravel())
                # The upper rail of a taper can turn more at the intervening
                # straight bridge. Only widen its angle fence, not the arcs.
                limits["angle"] = stats["upper"]
                if form == "类似提" and upper:
                    limits["angle"] = stats["q3"] + 5 * (stats["q3"] - stats["q1"])
            if len({c for c, _ in curves if c != ord(char)}) >= 20:
                for field in ("bow", "error"):
                    limits[field] = distribution([v[field] for v in pool])["upper"]
            cache[char] = limits
        for key, values in results.items():
            for row in values:
                if (row["form"], row["upper"]) == (form, upper) and key[0] in cache:
                    row["limits"] = cache[key[0]]
    for key, rows in results.items():
        for row in rows:
            limits = row.get("limits", {})
            for side, verified in zip(("left", "right"), row["native"], strict=True):
                m = row[side]
                if not verified:
                    m["state"] = "外缘未确认"
                elif not m["forward"]:
                    m["state"] = "折返"
                elif m["straight"]:
                    m["state"] = "直线"
                elif m["bow"] is None or limits.get("bow") is None:
                    m["state"] = "证据不足"
                elif m["bow"] > limits["bow"] or m["error"] > limits["error"]:
                    m["state"] = "需复核"
                else:
                    m["state"] = "弧度符合"
            limit = limits.get("angle")
            ready = (
                limit is not None
                and all(row["native"])
                and row["bridge"]["straight"]
                and row["bridge"]["forward"]
            )
            row["smooth"] = [
                angle <= limit if ready else None for angle in row["angles"]
            ]
    return results


def write(root, index, results):
    excluded = {k for k in index.get("links", {}).get("人工不通过", [])}
    grade(results, excluded)
    payload = {"snapshot": index["snapshot"], "rows": results}
    (root / "bridges.json").write_text(
        json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    )


def generate_bridges(root):
    index = read(root / "index.json")
    write(root, index, gather(root, index))


if __name__ == "__main__":
    generate_bridges(Path("build/stem10/horizontal-edges"))
