"""Return misplaced terminals to the correct side of a horizontal rail."""

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from songti.cut.features.width_transition import band, sides
from songti.cut.joins.outline_ops import good, pieces


def inspect_bar_ends(names, ps, group, change):
    """Measure the original rail once. Test each exchange against the current polygons."""
    for h, label in enumerate(names):
        bar = ps[h]
        if label not in ("横", "横折") or not good(bar):
            continue
        pair = band(bar, 0)
        if not pair:
            continue
        bottom, top = pair
        _vertical_caps(names, ps, h, bar, bottom, top, change)
        if label != "横":
            continue
        # A diagonal foot with a flat head adjoining the underside of a bar.
        if group(h, ["横", "撇折"]):
            foot = ps[h + 1]
            for cap in pieces(bar.intersection(box(-200, -200, 1200, bottom))):
                a, y, b, Y = cap.bounds
                if (
                    22 < bottom - y < 90
                    and 45 < b - a < 135
                    and a > bar.bounds[0] + 60
                    and b < bar.bounds[2] - 60
                    and foot.boundary.intersection(cap.boundary).length > 25
                ):
                    change(
                        "撇折笔头误归横画",
                        [h, h + 1],
                        [bar.difference(cap), foot.union(cap)],
                    )
        if h and group(h - 1, ["撇", "横"]):
            _left_arm(names, ps, h, bar, bottom, top, change)
        _inner_run(names, ps, h, bar, bottom, top, change)


def _vertical_caps(names, ps, h, bar, bottom, top, change):
    # A cap may be attached to the middle of a bar while the aligned
    # vertical terminates exactly at its opposite side.
    for j in range(max(0, h - 4), min(len(ps), h + 5)):
        if names[j] != "竖" or not good(ps[j]):
            continue
        v = ps[j]
        vb = band(v, 1)
        if not vb:
            continue
        x, X = vb
        if x - bar.bounds[0] < 65 or bar.bounds[2] - X < 80:
            continue
        if abs(v.bounds[3] - bottom) < 1:
            base = top
        elif 0 <= v.bounds[1] - top < 185 and v.distance(bar) < 0.01 and names[h] == "横":
            base = top
        else:
            continue
        if not any(
            abs(u[0] - x) < 1
            and abs(w[0] - x) < 1
            and abs(u[1] - w[1]) > 24
            and min(u[1], w[1]) == base
            for u, w in sides(bar)
        ):
            continue
        above = pieces(bar.intersection(box(-200, base, 1200, 1100)))
        for cap in above:
            a, y, b, Y = cap.bounds
            if abs(a - x) > 1 or not X - 1 <= b <= X + 55 or not 35 < Y - top < 198:
                continue
            if not any(
                abs(u[0] - X) < 1 and abs(w[0] - X) < 1 and min(u[1], w[1]) == base
                for u, w in sides(cap)
            ):
                continue
            bridge = box(x, bottom, X, top) if v.bounds[3] <= bottom + 1 else cap
            # A jagged seam can leave a small spur beneath the baseline.
            newbar = bar.difference(cap)
            if v.bounds[3] <= bottom + 1:
                seam = box(x, bottom - 24, X, bottom)
                if seam.difference(bar.union(v)).area < 0.01:
                    newbar = newbar.difference(seam)
                    bridge = bridge.union(seam)
            if change(
                "竖笔端部误归横画",
                [h, j],
                [newbar, unary_union([v, bridge, cap])],
            ):
                break


def _left_arm(names, ps, h, bar, bottom, top, change):
    # Horizontal interrupted by a crossing stem. Its missing left arm
    # is on a 撇, with two long edges at the exact same levels.
    p = ps[h - 1]
    right = p.bounds[2]
    left = bar.bounds[0]
    if 30 < left - right < 105 and abs(p.bounds[3] - top) > 65 and p.bounds[1] < bottom - 40:
        ends = []
        for y in (bottom, top):
            choices = [
                min(a[0], b[0])
                for a, b in sides(p)
                if a[1] == b[1] == y
                and abs(max(a[0], b[0]) - right) < 0.02
                and abs(a[0] - b[0]) > 55
            ]
            if choices:
                ends.append(min(choices))
        if len(ends) == 2 and abs(ends[0] - ends[1]) < 36:
            stem = box(right, bottom, left, top)
            for t in range(h + 1, min(h + 4, len(ps))):
                if (
                    names[t] not in ("竖", "撇")
                    or not good(ps[t])
                    or stem.difference(ps[t]).area > 0.01
                ):
                    continue
                wing = Polygon(
                    [
                        (ends[0], bottom),
                        (right, bottom),
                        (right, top),
                        (ends[1], top),
                    ]
                )
                change(
                    "横画左段误归撇",
                    [h - 1, h, t],
                    [p.difference(wing), unary_union([bar, stem, wing]), ps[t]],
                )
                break


def _inner_run(names, ps, h, bar, bottom, top, change):
    # A short horizontal inside a hook should reach its long upright.
    for j in range(max(0, h - 3), h):
        if names[j] != "横折钩" or not good(ps[j]):
            continue
        hook = ps[j]
        right = bar.bounds[2]
        if not 80 < hook.bounds[2] - right < 380 or hook.bounds[3] < top + 60:
            continue
        edges = []
        for y in (bottom, top):
            opts = [
                max(a[0], b[0])
                for a, b in sides(hook)
                if a[1] == b[1] == y and abs(min(a[0], b[0]) - right) < 5 and abs(a[0] - b[0]) > 50
            ]
            if opts:
                edges.append(max(opts))
        if (
            len(edges) == 2
            and abs(edges[0] - edges[1]) < 1
            and 42 < hook.bounds[2] - edges[0] < 144
        ):
            strip = box(right - 8, bottom, edges[0], top)
            change(
                "内横末段误归横折钩",
                [h, j],
                [bar.union(strip), hook.difference(strip)],
            )
