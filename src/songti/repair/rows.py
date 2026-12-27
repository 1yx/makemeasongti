"""Restore a single inversion in a regular stack of traversed horizontal strokes.

This pass sees only outlines and directed tracks. A straight upright has to
pass through the interior of every bar, and the other crossings must already
establish a top-to-bottom progression. Moving an outline also moves its track.
"""

from collections import Counter
from itertools import combinations, pairwise

from shapely.geometry import LineString

from songti.repair.shapes import poly


def _straight(track, axis, direction):
    """Monotone travel along one axis with little transverse motion."""
    along, across = zip(*((p[axis], p[1 - axis]) for p in track))
    span = direction * (along[-1] - along[0])
    return (
        span > 0
        and max(across) - min(across) < span / 10
        and all(direction * (b - a) >= 0 for a, b in pairwise(along))
    )


def stacks(paths, tracks):
    """Yield the bar indices in spatial order along each complete upright."""
    bars = {i: LineString(t) for i, t in enumerate(tracks) if _straight(t, 0, 1)}
    # With just two bars, there is no other row to establish the progression.
    if len(bars) < 3:
        return
    for post, t in enumerate(tracks):
        if not _straight(t, 1, -1):
            continue
        axis = LineString(t)
        rows = []
        for i, bar in bars.items():
            cross = axis.intersection(bar)
            if cross.is_empty or cross.geom_type != "Point":
                continue
            at = axis.project(cross, normalized=True)
            # Reject end contacts, even if two tips happen to coincide.
            if not (0.1 < at < 0.9 and 0.1 < bar.project(cross, normalized=True) < 0.9):
                continue
            if poly(paths[post]).contains(cross) and poly(paths[i]).contains(cross):
                rows.append((at, i))
        if len(rows) < 3:
            continue
        positions, order = zip(*sorted(rows))
        gaps = [v - u for u, v in pairwise(positions)]
        if min(gaps) <= 0 or max(gaps) > 1.5 * min(gaps):
            continue
        if min(order) < post < max(order):
            continue
        yield post, order


def rebuild(glyph, ink):
    paths, tracks = glyph["strokes"], glyph["medians"]
    pairs = {}
    for post, order in stacks(paths, tracks):
        inversions = [(b, a) for a, b in combinations(order, 2) if a > b]
        if len(inversions) == 1:
            pairs.setdefault(inversions[0], []).append(post)
    if not pairs:
        return glyph, []
    counts = Counter(i for pair in pairs for i in pair)
    result = dict(glyph, strokes=paths.copy(), medians=tracks.copy())
    events = []
    for (i, j), posts in pairs.items():
        if counts[i] != 1 or counts[j] != 1:
            continue
        for key in ("strokes", "medians"):
            result[key][i], result[key][j] = result[key][j], result[key][i]
        events.append(
            dict(
                kind="沿贯穿竖笔恢复平行横画的上下顺序",
                strokes=[i + 1, j + 1],
                posts=[k + 1 for k in posts],
            )
        )
    return result, events
