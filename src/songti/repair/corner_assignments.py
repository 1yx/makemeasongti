"""Local proposals for pen strokes touching a sloping contour.

Only simple polygon pairs enter the solver. In particular, changing the
number, name or code point of the target does not alter any calculation.
The gate testing submitted glyphs does not import this module.
"""

from functools import partial
from math import hypot

from shapely.geometry import Polygon, box
from shapely.ops import snap

from songti.cut.joins.intersecting_stems import ordered

EPS = 0.001


def plain(p):
    return not p.is_empty and p.is_valid and p.geom_type == "Polygon" and not p.interiors


def valid(earlier, other, left, right):
    if not plain(left) or not plain(right):
        return False
    a, b = earlier.area - left.area, right.area - other.area
    if (
        not 40 < a < 0.16 * earlier.area
        or not 10 < b < 0.32 * other.area
        or left.difference(earlier).area > EPS
        or other.difference(right).area > EPS
    ):
        return False
    return earlier.union(other).symmetric_difference(left.union(right)).area <= EPS


def continued(a, b, c, d):
    """Both adjacent edges of a sweep must point into the replacement."""
    ux, uy = b[0] - a[0], b[1] - a[1]
    vx, vy = c[0] - b[0], c[1] - b[1]
    wx, wy = d[0] - c[0], d[1] - c[1]
    if max(ux, uy, vx, vy, wx, wy) >= 0:
        return False
    norm = hypot(vx, vy)
    if not 25 < norm < 155:
        return False
    return (
        ux * vx + uy * vy > 0.965 * hypot(ux, uy) * norm
        and wx * vx + wy * vy > 0.965 * hypot(wx, wy) * norm
    )


def stem_and_sweep(polys, coords):
    # Look up opposing, coincident seams, in their geometric direction.
    seams = {}
    for j, ps in enumerate(coords):
        for n, b in enumerate(ps):
            a = ps[n - 1]
            if not (32 < b[0] - a[0] < 110 and 23 < b[1] - a[1] < 110):
                continue
            foot = ps[n - 2]
            low = ps[(n + 1) % len(ps)]
            if (
                abs(foot[0] - a[0]) > 0.05
                or abs(low[0] - b[0]) > 0.05
                or min(a[1] - foot[1], b[1] - low[1]) < 95
            ):
                continue
            seams[(b, a)] = j
    for i, ps in enumerate(coords):
        for n, c in enumerate(ps):
            b = ps[n - 1]
            j = seams.get((b, c))
            if j is None or i == j:
                continue
            # A ledge extending beyond the right rail then returning to it
            # with a short rounded corner belongs to the top of the post.
            ring = ps[n:] + ps[:n]
            for t in range(len(ring) - 2, max(1, len(ring) - 44), -1):
                a = ring[t]
                if a[1] > b[1] + 53:
                    break
                if not (
                    16 < a[1] - b[1] < 48
                    and abs(a[0] - b[0]) < 15
                    and 13 < ring[t + 1][0] - a[0] < 48
                    and -0.65 < (ring[t + 1][1] - a[1]) / (ring[t + 1][0] - a[0]) < -0.12
                ):
                    continue
                if not continued(ring[t - 1], a, c, ring[1]):
                    continue
                part = Polygon(ring[t:] + [c])
                if not plain(part):
                    continue
                clean = Polygon(ring[: t + 1])
                stem = polys[j].union(part)
                if valid(polys[i], polys[j], clean, stem):
                    yield i, j, clean, stem, "还原竖笔上端和撇的切线"


def sweep_and_bar(polys, coords):
    # An outward kink followed by a flat run occurs precisely over the
    # height of a transverse bar. Trace the falling edge to the lower rail.
    for i, ps in enumerate(coords):
        for n, b in enumerate(ps):
            a = ps[n - 1]
            if not (7 < b[0] - a[0] < 47 and 19 < a[1] - b[1] < 45):
                continue
            m = (n + 1) % len(ps)
            while m != n and abs(ps[m][1] - b[1]) < 0.05 and ps[m][0] < ps[m - 1][0]:
                m = (m + 1) % len(ps)
            c = ps[m - 1]
            if not (
                6 < a[0] - c[0] < 44 and 16 < b[0] - c[0] < 62 and continued(ps[n - 2], a, c, ps[m])
            ):
                continue
            for j, bar in enumerate(coords):
                if j == i or not bar or a not in bar or b not in bar:
                    continue
                # The bar must continue on both rails well past the crossing.
                if not all(
                    any(p[0] - b[0] > 85 and abs(p[1] - y) < 0.05 for p in bar)
                    for y in (a[1], b[1])
                ):
                    continue
                ring = ps[m - 1 :] + ps[: m - 1] if m else ps[-1:] + ps[:-1]
                clean = Polygon(ring[: ring.index(a) + 1])
                restored = polys[j].union(Polygon([a, b, c]))
                # Restore the whole crossing when the rail has ink on the
                # other side too. Do not extend beyond existing ink.
                starts = [p[0] for p in bar if abs(p[1] - c[1]) < 0.05 and 15 < c[0] - p[0] < 135]
                if starts:
                    x = max(starts)
                    block = box(x, c[1], b[0], a[1])
                    if block.difference(polys[i].union(polys[j])).area < EPS:
                        restored = restored.union(block)
                if valid(polys[i], polys[j], clean, restored):
                    yield i, j, clean, restored, "横笔贯穿高度内续接撇缘"


def frame_roof(polys, coords, *, medians):
    # Establish both long horizontal rails directly from their boundary
    # segments. The returning side of a turn must touch its far lower rail.
    for i, ps in enumerate(coords):
        for t, p in enumerate(ps):
            last = ps[t - 1]
            if last[0] - p[0] < 105 or abs(last[1] - p[1]) > 0.05:
                continue
            seq = ps[t:] + ps[:t]
            for n in range(2, min(10, len(seq) - 2)):
                q = seq[n]
                if (
                    not 19 < q[1] - p[1] < 46
                    or not -4 < q[0] - p[0] < 28
                    or abs(seq[n + 1][1] - q[1]) > 0.05
                    or seq[n + 1][0] - q[0] < 100
                ):
                    continue
                # This pass moves ink without refitting either track. The
                # horizontal entry must already advance along the span
                # shared by the two rails that will remain after the cut.
                (x, y), (next_x, _) = medians[i][:2]
                if not (
                    max(p[0], q[0]) <= x < min(last[0], seq[n + 1][0])
                    and p[1] <= y <= q[1]
                    and x < next_x
                ):
                    continue
                corner = seq[1:n]
                if not (
                    30 < p[0] - min(x for x, y in corner) < 99
                    and 9 < max(y for x, y in corner) - q[1] < 48
                ):
                    continue
                end = t - 1
                while (
                    end > t - len(ps)
                    and ps[end - 1][0] > ps[end][0]
                    and abs(ps[end - 1][1] - p[1]) < 0.05
                ):
                    end -= 1
                if not any(abs(r[0] - ps[end][0]) < 1 and r[1] < p[1] - 63 for r in ps):
                    continue
                wedge = Polygon(seq[: n + 1])
                if not plain(wedge):
                    continue
                for j, other in enumerate(coords):
                    if i == j or not other or p not in other:
                        continue
                    # A long straight upright must meet this exact inside corner.
                    v = other.index(p)
                    foot = other[(v + 1) % len(other)]
                    if abs(foot[0] - p[0]) > 0.05 or p[1] - foot[1] < 85:
                        continue
                    # Coincident seams may have been serialized with a
                    # collinear vertex on only one side of the contact.
                    vertical = snap(polys[j], wedge, 0.00001)
                    piece = snap(wedge, polys[j], 0.00001)
                    if vertical.boundary.intersection(piece.boundary).length < 18:
                        continue
                    if abs(polys[j].bounds[2] - p[0]) > 1:
                        continue
                    clean = Polygon([p] + seq[n:])
                    stem = vertical.union(piece)
                    if valid(polys[i], polys[j], clean, stem):
                        yield i, j, clean, stem, "竖头与相接横折分离"


def proposals(parts, medians):
    out = list(parts)
    events = []
    for find in (stem_and_sweep, sweep_and_bar, partial(frame_roof, medians=medians)):
        coords = [ordered(p) if plain(p) else [] for p in out]
        used = set()
        for i, j, a, b, reason in find(out, coords):
            if i in used or j in used:
                continue
            used.update((i, j))
            events.append(
                dict(strokes=[i + 1, j + 1], rule=reason, moved=round(out[i].area - a.area, 2))
            )
            out[i], out[j] = a, b
    return out, events
