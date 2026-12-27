"""Reconstruct broken or joined stems and the hooks attached to them."""

from shapely.geometry import Polygon, box

from songti.cut.features.width_transition import band
from songti.cut.joins.joint_seam import solid
from songti.cut.regions.joint_regions import polygons


def orphan_axes(parts, bad, names):
    """Frame strokes may have acquired detached pieces of a crossing elsewhere."""
    from shapely.ops import unary_union

    walls = [i for i in sorted(bad) if names[i] == "横折" and parts[i].geom_type == "MultiPolygon"]
    if len(walls) < 2:
        return
    change = {}
    loose = []
    for i in walls:
        ps = list(parts[i].geoms)
        keep = [q for q in ps if band(q, 0) and band(q, 1)]
        if len(keep) != 1:
            return
        change[i] = keep[0]
        loose.extend(q for q in ps if q != keep[0])
    for i in sorted(bad):
        if names[i] != "竖":
            continue
        for j in sorted(bad):
            if names[j] != "横":
                continue
            g = unary_union([*loose, parts[i], parts[j]])
            if not solid(g):
                continue
            v, h = band(g, 1), band(g, 0)
            if not v or not h:
                continue
            _x, y, _X, Y = g.bounds
            a, b = v
            lo, hi = h
            stem = box(a, y, b, Y)
            if not g.covers(stem) or not y + 80 < lo < hi < Y - 80:
                continue
            bar = g.difference(stem).union(box(a, lo, b, hi))
            if solid(bar) and band(bar, 0) == h and bar.bounds[1] == lo:
                yield "分离框外碎片还原横竖贯穿", {**change, i: stem, j: bar}


def divided_stems(parts, bad, names):
    from shapely.geometry import LineString
    from shapely.ops import split, unary_union

    for i in sorted(bad):
        p = parts[i]
        if names[i] != "竖弯钩":
            continue
        if not solid(p):
            continue
        v = band(p, 1)
        if not v:
            continue
        a, b = v
        if (
            i >= 4
            and names[i - 3 : i] == ["平撇", "横", "横"]
            and parts[i - 1].geom_type == "MultiPolygon"
            and len(parts[i - 1].geoms) == 2
        ):
            lower, bar = sorted(parts[i - 1].geoms, key=lambda g: g.centroid.y)
            if not lower.touches(p) or not parts[i - 2].touches(parts[i - 4]):
                continue
            peaks = [
                q for q in range(i - 4) if names[q] == "横折" and parts[q].touches(parts[i - 3])
            ]
            if len(peaks) != 1:
                continue
            pts = list(p.simplify(0.1).exterior.coords)
            left = sorted(u for u in pts if u[0] == a)
            right = sorted(u for u in pts if u[0] == b)
            if not left or len(right) < 3:
                continue
            pieces = sorted(
                polygons(split(p, LineString([left[-1], right[-1]]))),
                key=lambda t: -t.centroid.y,
            )
            if len(pieces) != 2:
                continue
            top, bot = pieces
            ends = sorted(u for u in right if abs(u[1] - lower.centroid.y) < 45)
            joins = sorted(u for u in lower.exterior.coords if u[0] == a)
            if len(ends) != 2 or len(joins) != 2:
                continue
            wings = list(polygons(split(bot, LineString(ends))))
            if len(wings) != 2:
                continue
            wing = max(wings, key=lambda t: t.centroid.y)
            cell = Polygon([*ends, *reversed(joins)])
            q = peaks[0]
            yield (
                "斜横贯穿竖弯钩并归还折峰",
                {
                    q: parts[q].union(parts[i - 3]),
                    i - 4: parts[i - 4].union(parts[i - 2]),
                    i - 3: top,
                    i - 2: bar,
                    i - 1: unary_union([lower, cell, wing]),
                    i: bot.difference(wing),
                },
            )


def hidden_joins(parts, bad, names):
    for i in sorted(bad):
        p = parts[i]
        if not solid(p):
            continue
        if i and names[i - 1 : i + 2] == ["撇", "竖", "横折"] and solid(parts[i - 1]):
            # A tiny horizontal ledge between a sloping shoulder and the
            # vertical shaft is inside the diagonal. Replace by a single chord.
            pts = list(p.simplify(0.05).exterior.coords)[:-1]
            for u in range(len(pts)):
                a, b, c, d = [pts[t % len(pts)] for t in range(u, u + 4)]
                if a[1] < d[1]:
                    a, b, c, d = d, c, b, a
                if not (
                    a[0] == p.bounds[2]
                    and b[1] == c[1]
                    and 0 < b[0] - c[0] < 7
                    and 15 < a[1] - b[1] < 55
                    and c[1] - d[1] > 70
                ):
                    continue
                patch = Polygon([a, b, c])
                if p.covers(patch) and parts[i - 1].covers(patch):
                    yield "斜穿竖肩消除内侧台阶", {i: p.difference(patch)}


def paired_stems(parts, bad, names):
    from shapely.ops import unary_union

    for i in sorted(bad):
        if i < 2 or names[i - 2 : i + 1] != ["横", "竖", "竖"]:
            continue
        prior, left, right = parts[i - 2 : i + 1]
        if not solid(left) or not solid(right):
            continue
        g = unary_union([prior, left, right])
        if not solid(g):
            continue
        h = band(g, 0)
        a, b = band(left, 1), band(right, 1)
        if not h or not a or not b or a[1] >= b[0]:
            continue
        lo, hi = h
        x, y, X, Y = g.bounds
        if not (x < a[0] - 60 and X > b[1] + 70 and y < lo - 30 and Y > hi + 40):
            continue
        lower = sorted(polygons(g.intersection(box(x, y, X, lo))), key=lambda q: q.centroid.x)
        upper = sorted(polygons(g.intersection(box(x, hi, X, Y))), key=lambda q: q.centroid.x)
        if len(lower) != 2 or len(upper) != 3 or upper[-1].bounds[0] < b[1]:
            continue
        bar = g.intersection(box(x, lo, X, hi)).union(upper[-1]).buffer(0)
        stems = [
            unary_union([u, d, box(v[0], lo, v[1], hi)]) for u, d, v in zip(upper, lower, [a, b])
        ]
        yield "双竖按上下断面还原贯穿横", {i - 2: bar, i - 1: stems[0], i: stems[1]}


def displaced_hook(parts, bad, names):
    """Recover a lost hook before choosing between competing local cuts."""
    from songti.cut.regions.partition_search import cap_across_rail

    for i in sorted(bad):
        p = parts[i]
        if names[i] != "撇" or p.geom_type != "MultiPolygon" or len(p.geoms) != 2:
            continue
        sweep, body = sorted(p.geoms, key=lambda t: t.centroid.x)
        for j in sorted(bad):
            if names[j] != "竖" or not parts[j].is_empty:
                continue
            trial = parts.copy()
            trial[i], trial[j] = sweep, body
            for _, changes in hidden_joins(trial, bad, names):
                if j not in changes:
                    continue
                for _, bridge in cap_across_rail(trial, bad, names):
                    if i in bridge and changes.keys().isdisjoint(bridge):
                        yield "分离弯钩并补齐撇头贯穿", {**changes, **bridge}
