"""Report likely ownership conflicts when a new seam cannot be inferred."""

from itertools import combinations

from shapely.geometry import LineString, Polygon

from songti.cut.joins.outline_ops import good
from songti.cut.joins.seam_review import shared_edges


def local_assignment_risks(names, parts):
    """Detect inconsistent local assignments without guessing a replacement."""

    def hit(rule, i, j):
        return {"rule": rule, "strokes": [i + 1, j + 1], "area": 0}

    bars = [i for i, n in enumerate(names) if n == "横" and good(parts[i])]
    for i, j in combinations(bars, 2):
        a, b = parts[i], parts[j]
        x, y, X, Y = a.bounds
        u, v, U, V = b.bounds
        # Two nested horizontal runs in one column, both ending on stems.
        # A detached right column or a bottom enclosure is not evidence.
        if (
            min(Y - y, V - v) > 0
            and v - Y > 2 * max(Y - y, V - v)
            and abs(x - u) < 0.2 * (X - x)
            and U - X > Y - y
            and X - x > 3 * (Y - y)
            and U - u > 3 * (V - v)
            and min(a.area / a.envelope.area, b.area / b.envelope.area) > 0.90
        ):

            def seated(p):
                _, lo, right, hi = p.bounds
                face = LineString([(right, lo), (right, hi)])
                return any(
                    n == "竖" and q.boundary.buffer(0.05).covers(face)
                    for n, q in zip(names, parts, strict=True)
                    if not q.is_empty
                )

            if seated(a) and seated(b):
                yield hit("同列横画上下次序颠倒", i, j)

    for j in range(1, len(parts)):
        i = j - 1
        a, b = parts[i], parts[j]
        if not good(b):
            continue
        x, y, X, Y = b.bounds
        if names[j] == "横" and a.geom_type == "MultiPolygon" and X - x > 4 * (Y - y):
            # The preceding disconnected outline owns an entire long bar
            # above this one, while the next supposed bar runs diagonally.
            if (
                j + 1 < len(parts)
                and names[j + 1] == "横"
                and good(parts[j + 1])
                and any(
                    p.bounds[3] > Y + 2 * (Y - y) and p.bounds[0] < x and p.bounds[2] > X
                    for p in a.geoms
                )
            ):
                left_side, d, r, t = parts[j + 1].bounds
                if r - left_side < 2 * (t - d) and t <= Y:
                    yield hit("断裂邻笔占用上方横画", i, j)
        if not good(a):
            continue
        if names[i] == "撇" and names[j] == "捺" and a.touches(b):
            # A branch above the seam continues the missing upper arm.
            for edge in shared_edges(a, b):
                left_side, d, r, t = edge.bounds
                if not (
                    abs(Y - t) < 0.1
                    and d > y
                    and 0 < r - left_side < t - d
                    and t - d > 0.12 * (Y - y)
                ):
                    continue
                level = t + 0.3 * (Y - y)
                slices = a.intersection(
                    LineString([(a.bounds[0] - 1, level), (a.bounds[2] + 1, level)])
                )
                runs = sorted(
                    q.bounds
                    for q in getattr(slices, "geoms", [slices])
                    if q.geom_type == "LineString" and q.length > 0.08 * (Y - y)
                )
                if len(runs) == 2 and runs[0][2] < left_side and runs[1][0] < r < runs[1][2]:
                    yield hit("撇捺交叉上支错分", i, j)
                    break
        if names[i] == "竖" and names[j] in ("横折", "横折钩") and a.touches(b):
            # The shared diagonal leaves a triangular spur above the fold's
            # top horizontal rail. Verify both rails and the native corner.
            for edge in shared_edges(a, b):
                left_side, d, r, t = edge.bounds
                w = a.bounds[2] - a.bounds[0]
                if not (
                    w > 0
                    and abs(t - a.bounds[3]) < 0.05
                    and abs(r - a.bounds[2]) < 0.05
                    and 0.72 * w < r - left_side <= w
                    and 0.65 * w < t - d < 1.3 * w
                ):
                    continue
                for u, v in b.simplify(0.05).exterior.coords:
                    if (
                        r < u < r + 0.3 * w
                        and 0.25 * w < v - d < 0.7 * w
                        and 0.25 < (t - v) / (u - left_side) < 0.65
                        and b.boundary.buffer(0.05).covers(
                            LineString([(left_side, t), (u, v), (u + w, v)])
                        )
                    ):
                        yield hit("竖头斜桥侵入横折起笔", i, j)
                        break

    for i, (name, p) in enumerate(zip(names, parts, strict=True)):
        if name != "撇折" or not good(p):
            continue
        # A pointed vertical fragment above the slant duplicates stem ink.
        coords = list(p.simplify(0.05).exterior.coords)[:-1]
        top = max(range(len(coords)), key=lambda j: coords[j][1])
        tip = coords[top]
        a, b = sorted([coords[top - 1], coords[(top + 1) % len(coords)]])
        if not (
            abs(tip[0] - a[0]) < 0.05
            and 0 < b[0] - a[0] < 0.75 * (tip[1] - a[1])
            and abs(a[1] - b[1]) < 0.2 * (tip[1] - a[1])
        ):
            continue
        spur = Polygon([a, b, tip])
        for j, (n, q) in enumerate(zip(names, parts, strict=True)):
            if (
                n == "竖"
                and good(q)
                and tip[1] - a[1] > 0.35 * (q.bounds[2] - q.bounds[0])
                and q.intersection(spur).area > 0.25 * spur.area
            ):
                yield hit("撇折起笔重复竖缘尖角", j, i)
                break
