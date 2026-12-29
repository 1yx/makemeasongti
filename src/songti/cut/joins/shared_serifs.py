"""Recover a level bar above the head of a long left-falling stroke.

The input is a pair of closed, restored outlines. The unwanted diagonal
underside is a seam, not an edge of the font. Keep the font's original return
on the sweep, and give the overlapping bar its own tangent, level return.
All coordinates in this module are in font units, positive y upwards.
"""

from math import dist

from shapely.geometry import LineString, Polygon

from songti.geometry import parse, shape
from songti.paths import commands

# Measured against shaft thickness in Wenjin. Exposed horizontal returns
# give the run. Unclipped contacts give the much lower shared tip height.
RETURN_RUN = 13 / 15
SHARED_TIP_HEIGHT = 1 / 6
AREA_EPS = 1e-5


def _ring(path):
    """A clockwise cycle of Bézier edges, including both endpoints of each edge."""
    if path.count("M") != 1:
        return []
    edges = []
    for op, args in commands(path):
        if op == "Z":
            break
        coords = tuple(map(float, args))
        points = tuple(zip(coords[::2], coords[1::2], strict=True))
        if op == "M":
            first = prev = points[0]
        elif op != "L" or prev != points[-1]:
            edges.append((prev, *points))
            prev = points[-1]
    if prev != first:
        edges.append((prev, first))
    # Cutting can leave extra nodes along the same sloping seam, including
    # across the closing point. Remove only straight-through subdivisions.
    for i in reversed(range(len(edges))):
        if len(edges[i - 1]) != 2 or len(edges[i]) != 2:
            continue
        (x, y), (u, v) = edges[i - 1]
        a, b = edges[i][-1]
        if (u - x) * (a - u) <= 0 or not 0 < (y - b) / (a - x) < 0.3:
            continue
        if abs((u - x) * (b - y) - (v - y) * (a - x)) < 1e-5:
            edges[i - 1] = ((x, y), (a, b))
            del edges[i]
    if sum(e[0][0] * e[-1][1] - e[0][1] * e[-1][0] for e in edges) > 0:
        return [e[::-1] for e in reversed(edges)]
    return edges


def _path(edges):
    parts = [("M", (edges[0][0],))]
    parts.extend(("MLQC"[len(edge) - 1], edge[1:]) for edge in edges)
    return (
        " ".join(
            f"{op} " + " ".join(f"{v:.15g}" for point in points for v in point)
            for op, points in parts
        )
        + " Z"
    )


def _heads(ring, line):
    """Find a plain head with an exposed left flank and a downward, leftward trace."""
    if len(line) < 2:
        return
    (x, y), (u, v) = line[0], line[-1]
    if not ring or u >= x or v >= y:
        return
    top = max(e[0][1] for e in ring)
    for i, edge in enumerate(ring):
        if len(edge) != 2:
            continue
        (ax, ay), (bx, by) = edge
        width = bx - ax
        if not (ax < x < bx and ay == top and 0 < ay - by < 0.3 * width):
            continue
        if abs(ay - y) > width / 2 or y - v < 3 * width or x - u < width:
            continue
        px, py = ring[i - 1][-2]
        if py >= ay or abs(ax - px) > ay - py:
            continue
        yield i, (ax - px) / (ay - py)


def _corner(left, slope, rise):
    """Meet the rising bevel with the exact incoming Bézier tangent."""
    x, y = left
    for (a, b), (u, v) in rise:
        dx, dy = u - a, v - b
        span = dx - slope * dy
        if span <= 0:
            continue
        t = (x - a + slope * (b - y)) / span
        if 0 < t <= 1:
            return a + t * dx, b + t * dy
    # At a grid-rounded peak the tangent may miss by less than half a font unit.
    peak = rise[-1][-1]
    if 0 < x + slope * (peak[1] - y) - peak[0] < 0.5:
        return peak


def _clip(cycle, k, corner, peak, level):
    """Intersect the sweep head with a straight wall that clipped the bar.

    Continue the visible descending bevel to the normal height of a rounded
    tip. Only its direction is used. No ink beyond the cut wall is added.
    """
    x, y = cycle[k][0]
    if y <= level:
        return k
    if y >= peak[1]:
        return
    reach = x + (x - peak[0]) * (y - level) / (peak[1] - y)
    if reach <= corner[0]:
        return
    slope = (level - corner[1]) / (reach - corner[0])
    while k < len(cycle) - 1 and len(cycle[k]) == 2:
        (x, y), (a, b) = cycle[k]
        if a > x or b >= y:
            return
        start = y - level - slope * (x - reach)
        end = b - level - slope * (a - reach)
        if start <= 0:
            return k
        if end < 0:
            t = start / (start - end)
            point = x + t * (a - x), y + t * (b - y)
            cycle[k : k + 1] = [((x, y), point), (point, (a, b))]
            return k + 1
        k += 1
    if k < len(cycle) - 1:
        return k


def _caps(bar, line, seam, slope):
    """Borrow the full underside, even if another stroke clipped the outward bevel."""
    left, right = seam
    if seam[::-1] not in bar or len(line) < 2:
        return
    # The last edge closes the cap along the shared seam, from right to left.
    n = bar.index(seam[::-1]) + 1
    cycle = bar[n:] + bar[:n]
    k = max(range(len(cycle)), key=lambda j: cycle[j][0][0])
    if k < 3 or k >= len(cycle) - 1:
        return
    crest = max(range(k), key=lambda j: cycle[j][0][1])
    start = crest
    while start and cycle[start - 1][0][1] < cycle[start][0][1]:
        start -= 1
    if not 0 < start < crest or any(len(e) != 2 for e in cycle[start - 1 : k]):
        return
    foot, peak, tip = (cycle[j][0] for j in (start, crest, k))
    bottom, top = left[1], foot[1]
    if cycle[start - 1][0][1] != top or len(cycle[0]) != 2 or cycle[0][-1][1] != bottom:
        return
    if not (bottom < top < peak[1] and foot[0] < peak[0] < right[0] < tip[0]):
        return
    (x, y), (u, v) = line[0], line[-1]
    if not (x < left[0] < u <= tip[0] and bottom < v < top and abs(y - v) < top - bottom):
        return
    corner = _corner(left, slope, cycle[start:crest])
    if corner is None or not right[1] < bottom <= tip[1] < corner[1]:
        return
    if corner == peak:
        # Only the horizontal owns the crest. Stop the sweep halfway up
        # the bevel if its tangent would take that entire crest with it.
        height = (peak[1] + top) / 2
        corner = left[0] + slope * (height - bottom), height
    if len(cycle[k]) == 2:
        k = _clip(cycle, k, corner, peak, bottom + (top - bottom) * SHARED_TIP_HEIGHT)
        if k is None:
            return
        tip = cycle[k][0]
    cap = [(left, corner), (corner, tip), *cycle[k:-1]]

    # A clipped tip may end directly on the lower rail. Otherwise round its
    # return into that rail, matching the original tangent at both ends.
    first = 0
    while first < k and len(cycle[first]) == 2 and cycle[first][-1][1] == bottom:
        first += 1
    shaft = cycle[first][0]
    if tip[1] == bottom:
        yield cap, [(tip, shaft), *cycle[first:k]], top
        return
    a, b = cycle[k][1]
    if a > tip[0] or b >= tip[1]:
        return
    control = tip[0] - (tip[0] - a) * (tip[1] - bottom) / (tip[1] - b)
    # A return normally runs for 13/15 of the shaft thickness. If the two
    # sampled curves cross near the tip, try a full thickness instead.
    for ratio in (RETURN_RUN, 1):
        end = tip[0] - (top - bottom) * ratio
        if left[0] < end < control <= tip[0]:
            rounded = (tip, (control, bottom), (end, bottom))
            yield cap, [rounded, (rounded[-1], shaft), *cycle[first:k]], top


def _polygon(path):
    loops = parse(path)
    if len(loops) == 1:
        p = Polygon(loops[0][0])
        if p.is_valid:
            return p


def _endpoints(cap, top, bar):
    """Locate the nib at the start of the sweep and in the bar's upper shoulder."""
    (_, corner), (_, tip) = cap[:2]
    # The seam measures the sweep shaft. Place the nib half a shaft-width
    # along the new sloping head, one grid unit inside its rim.
    radius = dist(cap[0][0], cap[-1][-1]) / 2
    length = dist(corner, tip)
    if length <= radius:
        return
    dx, dy = ((b - a) / length for a, b in zip(corner, tip, strict=True))
    entry = [round(corner[0] + dx * radius + dy), round(corner[1] + dy * radius - dx)]

    # Aim the last segment halfway between the shaft axis and the upper
    # rail. This finishes the horizontal in its own flared shoulder.
    left, base, right, _ = bar.bounds
    # Sample the sloping edge at the actual grid row of the output point.
    y = round((base + 3 * top) / 4)
    cross = bar.intersection(LineString([(left, y), (right, y)]))
    if not isinstance(cross, LineString) or cross.is_empty:
        return
    exit_point = [round(cross.bounds[2] - 1), y]
    return entry, exit_point


def _complete(strokes, medians, i, j, ink, sweep, slot, caps):
    """Keep the original ink union. Reject a third owner even inside a shared region."""
    for cap, bar, top in caps:
        patch = _polygon(_path(cap))
        if patch is None or (patch - ink).area > AREA_EPS:
            return
        before = _polygon(strokes[i])
        horizontal = _polygon(strokes[j])
        if before is None or horizontal is None or (patch - horizontal).area > AREA_EPS:
            return
        if any(
            (shape(parse(path)) & patch).area > AREA_EPS for n, path in enumerate(strokes) if n != j
        ):
            return
        p = _path([*sweep[:slot], *cap, *sweep[slot + 1 :]])
        q = _path(bar)
        a, b = _polygon(p), _polygon(q)
        if a is None or b is None or (b - horizontal).area > AREA_EPS:
            continue
        if (before - a).area > AREA_EPS or ((a | b) ^ (before | horizontal)).area > AREA_EPS:
            continue
        ends = _endpoints(cap, top, b)
        if not ends:
            continue
        start, end = ends
        down, across = medians[i], medians[j]
        if start[1] <= down[1][1] or end[0] <= across[-2][0]:
            continue
        new_down = [start, *down[1:]]
        new_across = [*across[:-1], end]
        down_path, across_path = LineString(new_down), LineString(new_across)
        if not down_path.is_simple or not across_path.is_simple:
            continue
        if a.covers(down_path) and b.covers(across_path):
            return p, q, new_down, new_across


def share_serifs(names: list[str], strokes: list[str], medians: list, ink) -> list[tuple[int, int]]:
    """Apply the two contours and their endpoints together. Log one-based slots."""
    changes = []
    bars = [i for i, name in enumerate(names) if name == "横"]
    if not bars or "撇" not in names[: bars[-1]] or ink.is_empty or not ink.is_valid:
        return changes
    for i, name in enumerate(names[: bars[-1]]):
        if name != "撇":
            continue
        sweep = _ring(strokes[i])
        for slot, slope in _heads(sweep, medians[i]):
            for j in bars:
                if j <= i:
                    continue
                caps = _caps(_ring(strokes[j]), medians[j], sweep[slot], slope)
                updated = _complete(strokes, medians, i, j, ink, sweep, slot, caps)
                if updated:
                    strokes[i], strokes[j], medians[i], medians[j] = updated
                    changes.append((i + 1, j + 1))
                    break
            else:
                continue
            break
    return changes


def split_turns(
    names: list[str], strokes: list[str], unresolved: list[int]
) -> list[tuple[int, int]]:
    """Locate a sloping cut that may have detached the bar of a bend.

    The rounded tip returns along a sloping seam to the lower rail. The
    other side belongs to an unresolved turning stroke. Keep both drawings
    intact and offer this pair to the whole-glyph search.
    """
    if not unresolved or "横" not in names:
        return []
    turns = {
        edge[::-1]: slot
        for slot in unresolved
        if "折" in names[slot - 1] or names[slot - 1] == "横撇"
        for edge in _ring(strokes[slot - 1])
        if len(edge) == 2
    }
    if not turns:
        return []
    pairs = []
    for i, name in enumerate(names):
        if name != "横":
            continue
        bar = _ring(strokes[i])
        for k, seam in enumerate(bar):
            if seam not in turns:
                continue
            (x, y), (u, v) = seam
            if not 0 < v - y < 0.3 * (x - u):
                continue
            tip, rail = bar[k - 1], bar[(k + 1) % len(bar)]
            if (
                len(tip) > 2
                and tip[0][0] > x
                and len(rail) == 2
                and rail[-1][1] == v
                and rail[-1][0] < u
            ):
                pairs.append((i + 1, turns[seam]))
    return pairs
