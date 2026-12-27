"""Use native horizontal and vertical edges to separate overlapping bars."""

from collections import defaultdict

from shapely.geometry import Point, box
from shapely.ops import unary_union


def horizontal_levels(p):
    lengths = defaultdict(float)
    coords = list(p.exterior.coords)
    for (x, y), (X, Y) in zip(coords, coords[1:]):
        if y == Y:
            lengths[y] += abs(X - x)
    return sorted(y for y, length in lengths.items() if length > 70)


def inspect_bars(names, ps, change, good, band, cut):
    for i, name in enumerate(names):
        if name == "横" and good(ps[i]):
            g = ps[i]
            pair = band(g, 0)
            if not pair:
                continue
            lo, hi = pair
            # A triangular overlap below a bar cannot belong to it if
            # both adjacent strokes cover it completely.
            if names[i + 1 : i + 3] == ["竖钩", "撇"] and 24 < lo - g.bounds[1] < 110:
                v, p = ps[i + 1 : i + 3]
                if good(v) and good(p) and v.bounds[3] > hi and p.bounds[3] <= hi + 1:
                    clean = g.intersection(box(-200, lo, 1200, 1100))
                    change("横下三角区重复覆盖竖钩和撇", [i, i + 1, i + 2], [clean, v, p])
        if names[i : i + 4] == ["竖", "横", "横", "竖"]:
            v, b, g, w = ps[i : i + 4]
            if b.geom_type != "MultiPolygon" or len(b.geoms) != 2 or not all(map(good, [g, v, w])):
                continue
            pair = band(g, 0)
            if not pair or band(v, 1) != band(w, 1) or not band(v, 1):
                continue
            lo, hi = pair
            right, upper = sorted(b.geoms, key=lambda p: p.bounds[1])
            if (
                upper.bounds[1] < hi + 30
                or g.bounds[2] > right.bounds[0] + 60
                or not right.intersects(g)
            ):
                continue
            allink = unary_union([v, right, g, w])
            bar = g.union(right).intersection(box(-200, lo, 1200, 1100))
            upperstem = v.intersection(box(-200, hi, 1200, 1100))
            lowerstem = allink.intersection(box(-200, -200, 1200, lo))
            change(
                "相邻横画错接竖身",
                [i, i + 1, i + 2, i + 3],
                [upperstem, upper, bar, lowerstem],
                min_ratio=0.4,
            )
        if names[i : i + 3] == ["横折", "横折钩", "竖"]:
            a, b, v = ps[i : i + 3]
            if a.geom_type != "Polygon" or not all(map(good, [b, v])) or not band(v, 1):
                continue
            levels = horizontal_levels(a)
            if len(levels) != 4:
                continue
            lo, hi, y, Y = levels
            x, X = band(v, 1)
            if not (
                20 < hi - lo < 45
                and 20 < Y - y < 45
                and y - hi > 80
                and a.bounds[1] >= lo - 0.01
                and v.bounds[3] > Y
                and b.bounds[1] < lo - 80
                and b.bounds[0] > X
            ):
                continue
            stem = box(x, hi, X, y)
            if stem.difference(a).area > 0.01:
                continue
            first = (
                a.intersection(box(-200, hi, 1200, 1100)).difference(stem).union(box(x, y, X, Y))
            )
            second = b.union(a.intersection(box(-200, lo, 1200, hi)))
            change(
                "横折钩横段误归上方横折",
                [i, i + 1, i + 2],
                [first, second, v],
                min_ratio=0.45,
            )
        # A falling stroke on the next unit was assigned the preceding
        # bar's finial. Use the two native flats on its own joined region.
        if names[i : i + 2] == ["撇", "横"] and i and names[i - 1] in ("竖", "竖钩"):
            p, g = ps[i : i + 2]
            if not good(p) or not good(g) or not band(g, 0):
                continue
            if p.bounds[2] > g.bounds[0] + 130 or p.bounds[3] - p.bounds[1] > 120:
                continue
            lo, hi = band(g, 0)
            if not (g.bounds[3] > hi + 120 and g.bounds[1] < lo - 100):
                continue
            prior = next(
                (
                    j
                    for j in range(i - 2, max(-1, i - 5), -1)
                    if names[j] == "横"
                    and ps[j].geom_type == "Polygon"
                    and ps[j].intersection(p).area > p.area * 0.6
                ),
                None,
            )
            if prior is None:
                continue
            coords = list(g.exterior.coords)

            def start(y, coords=coords):
                return min(
                    (
                        min(a[0], b[0])
                        for a, b in zip(coords, coords[1:])
                        if a[1] == b[1] == y and abs(a[0] - b[0]) > 40
                    ),
                    default=None,
                )

            a, b = start(lo), start(hi)
            if a is None or b is None or not 0 < b - a < 40:
                continue
            parts = cut(g, (a, lo), (b, hi))
            if len(parts) != 2:
                continue
            pie, bar = sorted(parts, key=lambda q: q.bounds[0])
            if bar.bounds[1] < lo - 1 or bar.bounds[3] > hi + 100:
                continue
            change(
                "撇与相邻横画错位",
                [prior, i, i + 1],
                [ps[prior].union(p), pie, bar],
                max_growth=4,
                min_ratio=0.3,
            )


def inspect_joined_frames(names, ps, change, good, band):
    for i in range(len(ps) - 2):
        a, b, c = ps[i : i + 3]
        if (
            names[i : i + 3] == ["竖", "竖", "横折弯钩"]
            and a.geom_type == "MultiPolygon"
            and len(a.geoms) == 2
            and good(b)
            and good(c)
        ):
            bar, stem = sorted(a.geoms, key=lambda p: p.bounds[1])
            if (
                good(stem)
                and good(bar)
                and band(stem, 1)
                and band(bar, 0)
                and bar.bounds[3] < min(stem.bounds[1], b.bounds[1])
                and bar.bounds[2] - bar.bounds[0] > 3 * (bar.bounds[3] - bar.bounds[1])
                and bar.intersection(c).length > 35
                and bar.bounds[1] > c.bounds[3] - 35
            ):
                change(
                    "折弯钩起横错归相邻竖",
                    [i, i + 2],
                    [stem, bar.union(c)],
                    min_ratio=0.4,
                )
        # Two aligned counters reveal a frame and its crossing middle stem.
        if (
            names[i : i + 4] != ["竖", "横折", "横", "撇"]
            or b.geom_type != "Polygon"
            or len(b.interiors) != 2
        ):
            continue
        p = ps[i + 3]
        if (
            not all(map(good, [a, c, p]))
            or a.difference(b).area > 0.01
            or c.difference(b).area > 0.01
        ):
            continue
        h, j = sorted([ring.bounds for ring in b.interiors])
        left_side, y, x, t = h
        X, Y, r, T = j
        pair = band(c, 0)
        if not (
            t == T
            and y == Y
            and 35 < X - x < 100
            and pair
            and pair[1] == y
            and abs(c.bounds[2] - r) < 1
        ):
            continue
        bar = box(left_side, pair[0], r, y)
        stem = box(x, y, X, t)
        if stem.difference(b).area > 0.01 or bar.difference(b).area > 0.01:
            continue
        turn = b.difference(unary_union([a, bar, stem]))
        change(
            "横折重复覆盖框内笔画",
            [i, i + 1, i + 2, i + 3],
            [a, turn, bar, p.union(stem)],
            min_ratio=0.34,
        )


def detached_crossings(ink, bounds, names):
    """Find a detached stem with complete bars from four native corners per crossing."""
    n = len(names) - 1
    if n < 2 or names != ["横"] * n + ["竖"]:
        return
    window = box(*bounds.flatten())
    candidates = []
    for p in getattr(ink, "geoms", [ink]):
        if p.geom_type != "Polygon" or p.interiors or p.intersection(window).area < 0.5 * p.area:
            continue
        levels = horizontal_levels(p)
        if len(levels) != 2 * n:
            continue
        # All four inner corners must lie on the same two vertical rails.
        points = list(p.exterior.coords)
        rails = None
        for low, high in zip(levels[::2], levels[1::2]):
            if not 19 < high - low < 46:
                break
            xs = {x for x, y in points if y == low} & {x for x, y in points if y == high}
            # Flat rectangular bar ends also repeat their x coordinate.
            # Only the inner corners have ink on both sides at mid-height.
            xs = {x for x in xs if p.contains(Point(x, (low + high) / 2))}
            if len(xs) != 2 or not 35 < max(xs) - min(xs) < 90:
                break
            if rails is not None and xs != rails:
                break
            rails = xs
        else:
            left, right = sorted(rails)
            if (
                p.bounds[1] < levels[0] - 35
                and p.bounds[3] > levels[-1] + 35
                and p.covers(box(left, levels[0] - 30, right, levels[-1] + 30))
            ):
                # Each crossing needs a complete arm on both sides. Do not
                # mistake a terminal contact or connected frame for a cross.
                outside = p.difference(box(left, p.bounds[1], right, p.bounds[3]))
                bars = []
                for low, high in zip(levels[::2], levels[1::2]):
                    cell = box(left, low, right, high)
                    wings = [
                        g
                        for g in getattr(outside, "geoms", [outside])
                        if g.intersection(cell).length >= high - low - 0.01
                    ]
                    if len(wings) != 2:
                        break
                    bars.append(unary_union([cell, *wings]))
                else:
                    stem = p.difference(unary_union(bars)).union(
                        box(left, levels[0] - 30, right, levels[-1] + 30)
                    )
                    parts = [*reversed(bars), stem]
                    # Reject additional branches (e.g. a falling stroke at the
                    # top), allowing only the small overhang of a stem serif.
                    if (
                        stem.bounds[0] >= left - 0.01
                        and stem.bounds[2] <= right + (right - left)
                        and all(g.geom_type == "Polygon" and not g.interiors for g in parts)
                        and unary_union(parts).symmetric_difference(p).area < 0.01
                        and all(
                            bar.intersection(stem).area <= (right - left) * (hi - lo) + 0.01
                            for bar, lo, hi in zip(bars, levels[::2], levels[1::2])
                        )
                    ):
                        candidates.append((p, parts))
    if len(candidates) == 1:
        return candidates[0]


def interleaved_regions(ink, atoms, models, key):
    """Anchor a crossing frame and its detached left/right insert in writing order."""
    glyph = models[key]["glyph"]
    if glyph.get("operator") != "⿻" or ink.geom_type != "MultiPolygon" or len(ink.geoms) != 3:
        return
    _, inner = glyph["operandList"]
    if models[inner]["glyph"].get("operator") != "⿰":
        return
    groups = [[], [], []]
    sides = {f"{inner}[0]": 1, f"{inner}[1]": 2}
    for i, atom in enumerate(atoms):
        path = atom["path"]
        if path[0] == f"{key}[0]":
            groups[0].append(i)
        elif len(path) > 1 and path[0] == f"{key}[1]" and path[1] in sides:
            groups[sides[path[1]]].append(i)
        else:
            return
    if not all(groups) or groups[1][-1] >= groups[2][0]:
        return
    # Keep the catalog slots, including interrupted sequences. A long upper
    # bar belongs with its through-stem, ahead of the flanking strokes.
    names = [atoms[i]["feature"] for i in groups[0] if i < groups[1][0]]
    if not any(a == "横" and b == "竖" for a, b in zip(names, names[1:])):
        return
    frame, left, right = sorted(ink.geoms, key=lambda p: p.bounds[3], reverse=True)
    left, right = sorted((left, right), key=lambda p: p.bounds[0])
    x0, bottom, x1, _ = frame.bounds
    low = max(left.bounds[1], right.bounds[1])
    high = min(left.bounds[3], right.bounds[3])
    if low >= high or bottom >= min(left.bounds[1], right.bounds[1]):
        return
    above = max(left.bounds[3], right.bounds[3])
    levels = [y for y in horizontal_levels(frame) if y > above]
    if len(levels) != 2:
        return
    # Read the exposed stem just below the crossbar. Lower diagonals may
    # branch out, but the stem must remain continuous between both sides.
    stem = frame.intersection(box(x0, high, x1, (above + levels[0]) / 2))
    if stem.is_empty:
        return
    west, _, east, _ = stem.bounds
    if not left.bounds[2] < west < east < right.bounds[0]:
        return
    if not frame.covers(box(west, low, east, levels[1])):
        return
    if not frame.covers(box(left.bounds[2], levels[0], right.bounds[0], levels[1])):
        return
    return list(zip(groups, (frame, left, right)))


def inserted_rows(ink, atoms, glyph, key):
    """Locate interrupted top-bottom layouts from a vertical stack of counters."""
    if (
        glyph.get("operator") != "⿱"
        or not glyph.get("order")
        or glyph.get("parameters", {}).get("gap2", 0) >= 0
        or ink.geom_type != "Polygon"
        or len(ink.interiors) < 2
    ):
        return
    outer, inner = [
        [i for i, atom in enumerate(atoms) if atom["path"][0] == f"{key}[{slot}]"]
        for slot in range(2)
    ]
    if (
        not outer
        or not inner
        or len(outer) + len(inner) != len(atoms)
        or not outer[0] < inner[0] < inner[-1] < outer[-1]
        or inner != list(range(inner[0], inner[-1] + 1))
    ):
        return
    rows = sorted((r.bounds for r in ink.interiors), key=lambda b: b[1])
    if len(rows) + 1 != len(inner) or any(not atoms[i]["feature"].startswith("横") for i in inner):
        return
    # Each column edge must line up. The intervening bars measure the
    # local weight. Leave room for a terminal or a shoulder beyond each bar.
    if len({(x, X) for x, _, X, _ in rows}) != 1:
        return
    weights = [b[1] - a[3] for a, b in zip(rows, rows[1:])]
    if min(weights) <= 0 or max(weights) >= min(Y - y for _, y, _, Y in rows):
        return
    margin = 2.25 * sum(weights) / len(weights)
    low, high = rows[0][1] - margin, rows[-1][3] + margin
    if ink.bounds[1] < low < high < ink.bounds[3]:
        return outer, inner, low, high
