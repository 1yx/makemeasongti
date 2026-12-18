"""Rejoin interrupted strokes only when both banks of the seam agree."""

from shapely.geometry import Polygon
from shapely.ops import unary_union


def edges(g):
    pts = list(g.simplify(1e-6).exterior.coords)
    return list(zip(pts, pts[1:]))


def strips(g):
    # Two almost parallel, nearly horizontal edges. Keep their actual
    # endpoints to handle rising bars as well as flat ones.
    spans = [
        sorted((u, v))
        for u, v in edges(g)
        if abs(u[0] - v[0]) > 42 and abs(u[1] - v[1]) < 0.25 * abs(u[0] - v[0])
    ]
    for a, b in spans:
        slope = (b[1] - a[1]) / (b[0] - a[0])
        for c, d in spans:
            if abs((d[1] - c[1]) / (d[0] - c[0]) - slope) > 0.025:
                continue
            if 19 < c[1] - a[1] - (c[0] - a[0]) * slope < 45:
                yield (a, c), (b, d), slope


def reconnect(bar, stem, cut):
    for left, right, slope in strips(bar):
        for start, end, m in strips(stem):
            if abs(m - slope) > 0.02:
                continue
            for a, b, join in [(end, left, end), (right, start, start)]:
                if not all(
                    33 < v[0] - u[0] < 104
                    and abs(v[1] - u[1] - slope * (v[0] - u[0])) < 2
                    for u, v in zip(a, b)
                ):
                    continue
                if not (
                    stem.bounds[1] < a[0][1] - 55 and stem.bounds[3] > b[1][1] + 55
                ):
                    continue
                bridge = Polygon([*a, *reversed(b)])
                if not bridge.is_valid or bridge.difference(stem).area > 0.01:
                    continue
                parts = cut(stem, *join)
                if len(parts) != 2:
                    continue
                body, wing = sorted(parts, key=lambda p: -p.intersection(bridge).area)
                if (
                    wing.bounds[3] - wing.bounds[1] > 175
                    or wing.bounds[2] - wing.bounds[0] < 74
                ):
                    continue
                if wing.intersection(bar).area > 5:
                    continue
                yield unary_union([bar, bridge, wing]), body


def folded_crossing(bar, stem):
    """Restore a V cut from the flat arm only inside a through-going stem."""
    from shapely.geometry import LineString
    pts = list(bar.simplify(.01).exterior.coords)[:-1]
    for i, tip in enumerate(pts):
        a, b = pts[i-1], pts[(i+1) % len(pts)]
        left, right = sorted((a,b))
        y = left[1]
        if not (abs(y-right[1]) < .01 and 35 < right[0]-left[0] < 100
                and left[0] < tip[0] < right[0] and 3 < y-tip[1] < 24):
            continue
        if not all(abs(p[1]-y) < .01 for p in (pts[i-2],pts[(i+2)%len(pts)])):
            continue
        wedge = Polygon([left,tip,right])
        if wedge.intersection(bar).area > .001 or wedge.difference(stem).area > .001:
            continue
        # The other edge of the horizontal must continue past both sides.
        if not any(abs(u[1]-v[1]) < .01 and 18 < y-u[1] < 46
                   and min(u[0],v[0]) < left[0]-10 and max(u[0],v[0]) > right[0]+10
                   for u,v in edges(bar)):
            continue
        if stem.covers(LineString([(tip[0], y-60), (tip[0], y+30)])):
            return bar.union(wedge)


def inspect_crossings(names, ps, change, good, band, cut):
    for i, label in enumerate(names):
        if not good(ps[i]):
            continue
        if label == "竖折":
            for j, other in enumerate(names):
                if other != "横折钩" or not good(ps[j]):
                    continue
                fixed = folded_crossing(ps[i], ps[j])
                if fixed is not None:
                    change("竖折横段交叉补齐", [i, j], [fixed, ps[j]], min_delta=.01)
        if label == "横":
            for j in range(max(0, i - 4), min(len(ps), i + 5)):
                if names[j] not in ("竖", "斜钩", "竖钩", "横折钩") or not good(ps[j]):
                    continue
                g, s = ps[i], ps[j]
                if g.distance(s) > 0.01:
                    continue
                if any(
                    change("横画断段误归交叉笔", [i, j], pair)
                    for pair in reconnect(g, s, cut)
                ):
                    break
        if label == "平撇":
            # An aligned stem starts exactly one bar below a detached
            # rectangular extension hanging from the falling stroke.
            for j in range(i + 2, min(len(ps), i + 5)):
                if names[j] != "竖钩" or not good(ps[j]):
                    continue
                g, v = ps[i], ps[j]
                vb = band(v, 1)
                if not vb:
                    continue
                x, X = vb
                y = v.bounds[3]
                if not 20 < g.bounds[1] - y < 44:
                    continue

                def top(t):
                    return max(
                        (
                            max(a[1], b[1])
                            for a, b in edges(g)
                            if abs(a[0] - t) < 0.01
                            and abs(b[0] - t) < 0.01
                            and abs(min(a[1], b[1]) - g.bounds[1]) < 0.01
                        ),
                        default=y,
                    )

                l, r = top(x), top(X)
                if min(l, r) < y + 90 or abs(l - r) > 28:
                    continue
                extension = Polygon([(x, y), (X, y), (X, r), (x, l)])
                for h in range(i + 1, j):
                    if (
                        names[h] == "横"
                        and good(ps[h])
                        and abs(ps[h].bounds[1] - y) < 0.01
                    ):
                        if change(
                            "平撇下方竖段误归撇",
                            [i, j, h],
                            [g.difference(extension), v.union(extension), ps[h]],
                        ):
                            break
        if i + 1 >= len(ps) or not good(ps[i + 1]):
            continue
        g, s = ps[i : i + 2]
        if label == "横折钩" and names[i + 1] == "撇":
            # Trim a duplicated horizontal tab on the falling stroke.
            span = band(g, 0)
            if not span:
                continue
            lo, hi = span
            if s.bounds[1] > lo - 100 or s.bounds[3] < hi + 80:
                continue
            for (a, c), (b, d), _ in strips(s):
                if (
                    max(abs(a[1] - lo), abs(c[1] - hi), abs(b[1] - lo), abs(d[1] - hi))
                    > 0.5
                    or abs(a[0] - c[0]) > 18
                ):
                    continue
                parts = cut(s, a, c)
                if len(parts) != 2:
                    continue
                tab, body = sorted(parts, key=lambda p: p.area)
                if tab.difference(g).area < 0.01 and tab.bounds[3] - tab.bounds[1] < 46:
                    if change("撇身重复覆盖横段", [i, i + 1], [g, body]):
                        break
        if label == "横撇" and names[i + 1] == "捺":
            # Four re-entrant corners of the X. The short upper arm ends
            # at the left/top corners. The right foot is still on 横撇.
            if g.bounds[2] - s.bounds[2] < 105 or s.bounds[1] - g.bounds[1] < 75:
                continue
            shared = g.boundary.intersection(s.boundary)
            if shared.geom_type == "MultiLineString":
                shared = max(shared.geoms, key=lambda part: part.length)
            if shared.geom_type != "LineString" or not 32 < shared.length < 115:
                continue
            l, t = sorted([shared.coords[0], shared.coords[-1]])
            if l[1] >= t[1] or abs(s.bounds[1] - l[1]) > 0.01:
                continue
            coords = list(g.simplify(2).exterior.coords)[:-1]
            right = [
                p
                for p in coords
                if 38 < p[0] - l[0] < 122 and abs(p[1] - l[1]) < 25 and p[0] > t[0] + 12
            ]
            bottom = [
                p
                for p in coords
                if 35 < t[1] - p[1] < 152 and abs(p[0] - t[0]) < 25 and p[1] < l[1] - 18
            ]
            if len(right) != 1 or len(bottom) != 1:
                continue
            r, b = right[0], bottom[0]
            parts = cut(g, r, b)
            if len(parts) != 2:
                continue
            foot, body = sorted(parts, key=lambda p: p.bounds[3])
            if foot.bounds[0] < l[0] or foot.bounds[2] < r[0] + 90:
                continue
            cross = Polygon([l, t, r, b])
            if cross.difference(body).area > 0.01:
                continue
            change(
                "捺脚误归横撇",
                [i, i + 1],
                [body, unary_union([s, cross, foot])],
                max_growth=2.65,
            )

    # The long crossbar can also be duplicated on the opposite, falling
    # side. Recheck after reconnecting its right end to keep audit idempotent.
    for i, name in enumerate(names):
        if name != "撇" or not good(ps[i]):
            continue
        for j in range(i + 1, min(len(ps), i + 5)):
            if names[j] != "横" or not good(ps[j]):
                continue
            s, g = ps[i], ps[j]
            span = band(g, 0)
            if not span or s.bounds[1] > span[0] - 100 or s.bounds[3] < span[1] + 80:
                continue
            for (a, c), (b, d), _ in strips(s):
                if (
                    max(abs(pt[1] - y) for pt, y in zip((a, c, b, d), span * 2)) > 1
                    or abs(b[0] - d[0]) > 10
                    or a[0] < g.bounds[0] + 40
                ):
                    continue
                parts = cut(s, b, d)
                if len(parts) != 2:
                    continue
                tab, body = sorted(parts, key=lambda p: p.area)
                if tab.bounds[3] - tab.bounds[1] < 46 and tab.difference(g).area < 0.01:
                    if change("撇身左侧重复覆盖横段", [i, j], [body, g]):
                        break


def inspect_falling_seams(names, ps, change, good, band, cut):
    """A bar starting on a falling stroke must leave its right edge continuous."""
    for i in range(len(ps) - 1):
        if names[i : i + 2] != ["撇", "横"]:
            continue
        p, bar = ps[i : i + 2]
        if not good(p) or not good(bar) or not p.intersects(bar):
            continue
        span = band(bar, 0)
        if not span or p.bounds[1] > span[0] - 60 or p.bounds[3] < span[1] + 60:
            continue
        whole = p.union(bar)
        if not good(whole):
            continue
        # Work on the outside contour. Projected cuts and any overlapping
        # fill from straightening the bar disappear in the union.
        ring = list(whole.simplify(1e-6).exterior.coords)[:-1]

        def endpoints(y, sign):
            for n, a in enumerate(ring):
                if abs(a[1] - y) > 1e-5:
                    continue
                for step in (-1, 1):
                    rail = ring[(n + step) % len(ring)]
                    curve = ring[(n - step) % len(ring)]
                    if (
                        rail[0] - a[0] > 45
                        and abs(rail[1] - y) < 1e-5
                        and (curve[1] - y) * sign > 0
                        and (curve[0] - a[0]) * sign > 0
                    ):
                        yield a, (curve[0] - a[0]) / (curve[1] - y)

        low, high = [list(endpoints(y, s)) for y, s in zip(span, (-1, 1))]
        if len(low) != 1 or len(high) != 1:
            continue
        (a, m), (b, n) = low[0], high[0]
        slope = (b[0] - a[0]) / (b[1] - a[1])
        if not (0 < slope < 1.6 and max(abs(slope - m), abs(slope - n)) < 0.16):
            continue
        parts = cut(whole, a, b)
        if len(parts) != 2:
            continue
        body, arm = sorted(parts, key=lambda q: q.bounds[0])
        if (
            body.difference(p).area > 0.01
            or bar.difference(arm).area > 0.01
            or arm.bounds[0] < a[0] - 0.01
            or arm.bounds[1] < a[1] - 0.01
        ):
            continue
        spur = p.difference(body)
        if (
            spur.area < 40
            or spur.bounds[2] - a[0] > 110
            or spur.difference(arm).area > 0.01
        ):
            continue
        change("撇右侧折入横画", [i, i + 1], [body, arm])


def inspect_tabs(names, ps, change, good, band, cut):
    """Confirm a protrusion using a second stroke before reassigning any ink."""
    from shape_guard import detours
    from shapely.geometry import box

    for i, p in enumerate(ps):
        if not good(p):
            continue
        for hit in detours(p):
            a, b = sorted(hit["seam"], key=lambda pt: pt[1])
            if not (19 < b[1] - a[1] < 46 and abs(a[0] - b[0]) < 28):
                continue
            parts = cut(p, a, b)
            if len(parts) != 2:
                continue
            tab, body = sorted(parts, key=lambda part: part.area)
            l, lo, r, hi = tab.bounds
            if hi - lo > 46 or tab.area < 0.025 * p.area or r - l < 40:
                continue
            for j, g in enumerate(ps):
                if names[j] != "横" or i == j or not good(g):
                    continue
                span = band(g, 0)
                if not span or max(abs(span[0] - lo), abs(span[1] - hi)) > 0.1:
                    continue
                if tab.difference(g).area < 0.01:
                    if change("笔身重复覆盖横画", [i, j], [body, g]):
                        break
                # The missing end of a bar can be separated by a crossing
                # stem. Its entire connecting strip must already be ink.
                gap = g.bounds[0] - r
                if not (30 < gap < 95 and r - l > 90 and hit["depth"] > 90):
                    continue
                bridge = box(r - 3, lo, g.bounds[0] + 3, hi)
                stem = next(
                    (
                        t
                        for t, q in enumerate(ps)
                        if t not in (i, j)
                        and good(q)
                        and q.bounds[1] < lo - 60
                        and q.bounds[3] > hi + 60
                        and bridge.difference(q.union(tab).union(g)).area < 0.01
                    ),
                    None,
                )
                if stem is not None and change(
                    "笔身误连横画端部",
                    [i, j, stem],
                    [body, unary_union([tab, bridge, g]), ps[stem]],
                ):
                    break
            else:
                continue
            break


def inspect_crossing_caps(names, ps, change, good, cut):
    """A stem can start above a crossing even when its slot is not adjacent."""
    from shape_guard import detours

    for i, p in enumerate(ps):
        if names[i] not in ("撇", "平撇") or not good(p):
            continue
        for hit in detours(p):
            a, b = sorted(hit["seam"])
            if not (40 < b[0] - a[0] < 115 and 25 < b[1] - a[1] < 100):
                continue
            pair = cut(p, a, b)
            if len(pair) != 2:
                continue
            tab, body = sorted(pair, key=lambda q: q.area)
            corners = list(tab.simplify(0.01).exterior.coords)[:-1]
            if len(corners) != 3:
                continue
            top = max(corners, key=lambda q: q[1])
            if abs(top[0] - a[0]) > 0.01 or not 5 < top[1] - b[1] < 40:
                continue
            for j in range(i + 1, min(i + 5, len(ps))):
                v = ps[j]
                if not names[j].startswith("竖") or not good(v):
                    continue
                if abs(v.bounds[0] - a[0]) > 0.01 or v.distance(p) > 0.01:
                    continue
                for l, r in edges(v):
                    l, r = sorted([l, r])
                    if (
                        abs(l[0] - a[0]) > 0.01
                        or not 40 < r[0] - l[0] < 95
                        or not 0 <= b[0] - r[0] < 32
                        or abs(r[1] - v.bounds[3]) > 0.01
                        or not 20 < a[1] - l[1] < 95
                        or not 20 < b[1] - r[1] < 95
                    ):
                        continue
                    cap = Polygon([l, r, b, top])
                    if cap.is_valid and change(
                        "穿撇的竖笔缺少上端", [i, j], [body, v.union(cap)]
                    ):
                        break
                else:
                    continue
                break


def continuous_at(ring, endpoint, min_chord=23.85):
    """Check the two sides of a possible splice at a fixed arc distance."""
    from shapely.geometry import Point

    pt = Point(endpoint)
    if ring.distance(pt) > 0.001:
        return False
    t = ring.project(pt)
    a, b = [ring.interpolate((t + delta) % ring.length) for delta in (-12, 12)]
    return a.distance(b) > min_chord


def inspect_splices(names, ps, change, good, cut):
    """A protruding arm and a truncated neighbour may share a false end cut."""
    from shape_guard import detours

    for i, p in enumerate(ps):
        if not good(p):
            continue
        for hit in detours(p):
            if hit["depth"] < 60:
                continue
            parts = cut(p, *hit["seam"])
            if len(parts) != 2:
                continue
            tab, body = sorted(parts, key=lambda x: x.area)
            if tab.area > 0.32 * p.area or not good(tab):
                continue
            candidates = []
            for j, g in enumerate(ps):
                if i == j or not good(g) or tab.intersection(g).area > 0.01:
                    continue
                seam = tab.boundary.intersection(g.boundary)
                if seam.geom_type != "LineString" or not 20 < seam.length < 100:
                    continue
                ends = [seam.coords[0], seam.coords[-1]]
                joined = tab.union(g)
                if good(joined) and all(
                    continuous_at(joined.exterior, e) for e in ends
                ):
                    candidates.append((j, joined))
            if len(candidates) == 1:
                j, joined = candidates[0]
                if change("沿两侧连续边缘归还错接笔段", [i, j], [body, joined]):
                    break
