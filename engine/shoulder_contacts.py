"""Recover a short stem joint hidden by a longer chord across a return curve."""

from math import dist

from shapely.geometry import LineString, Polygon

from engine.joint_seam import solid


def native_returns(loops, corners):
    """Follow a rail to the next concavity, possibly across several curves."""
    for pts, _, lines, nodes in loops:
        straight = {(tuple(p), tuple(q)) for p, q in lines}
        ring = list(map(tuple, nodes))
        for i, b in enumerate(ring):
            prev = ring[i - 1]
            if (
                b not in corners
                or (prev, b) not in straight
                or abs(prev[0] - b[0]) > 0.01
                or prev[1] >= b[1]
            ):
                continue
            last = b
            for j in range(1, len(ring)):
                c = ring[(i + j) % len(ring)]
                if (
                    (last, c) in straight
                    or c[0] >= last[0]
                    or dist(b, c) > b[1] - prev[1]
                ):
                    break
                if c in corners:
                    # Retain the exact original samples for curve recovery.
                    start, end = (
                        int(((pts == p).all(axis=1)).argmax()) for p in (b, c)
                    )
                    count = (end - start) % len(pts)
                    arc = [tuple(pts[(start + t) % len(pts)]) for t in range(count + 1)]
                    yield b, c, arc
                    break
                last = c


def restore_returns(parts, names, loops, corners, edges, ink, locked=()):
    """Try the alternative chord between the two rails before straightening.

    Only move a complete native arc bounded by an existing shared chord.
    Fixed operand boundaries, through arms and ambiguous junctions stay put.
    """
    if "竖" not in names:
        return
    for b, c, arc in native_returns(loops, corners):
        for old, source in list(edges.items()):
            if c not in old or source not in ("junction", "transfer", "short-contact"):
                continue
            a = old[0] if old[1] == c else old[1]
            if (
                a not in corners
                or a[1] <= b[1]
                or abs(a[0] - b[0]) > a[1] - b[1] + 0.01
            ):
                continue
            # Prefer a short connection running up the shaft, only if
            # it closes a pocket against one uninterrupted native return.
            if dist(a, b) >= min(dist(a, c), dist(b, c)):
                continue
            new = tuple(sorted((a, b)))
            seam = LineString(new)
            if not seam.relate_pattern(ink, "1FF******"):
                continue
            pocket = Polygon([a, *arc])
            if not solid(pocket) or not ink.covers(pocket):
                continue
            shared = LineString(old)
            pair = [
                i for i, p in enumerate(parts) if solid(p) and p.boundary.covers(shared)
            ]
            if len(pair) != 2 or any(i in locked for i in pair):
                continue
            i, j = pair
            if parts[j].covers(pocket):
                i, j = j, i
            stem, other = parts[i], parts[j]
            if (
                names[i] != "竖"
                or not stem.covers(pocket)
                or not stem.contains(seam)
                or pocket.area > 0.05 * min(stem.area, other.area)
                or stem.intersection(other).area > 1e-6
                or not stem.boundary.covers(LineString(arc))
                or any(
                    not p.disjoint(pocket) for n, p in enumerate(parts) if n not in pair
                )
            ):
                continue
            body, restored = stem.difference(pocket), other.union(pocket)
            if not (
                solid(body)
                and solid(restored)
                and body.boundary.covers(seam)
                and restored.boundary.covers(seam)
                and body.intersection(restored).area < 1e-6
                and (body | restored).symmetric_difference(stem | other).area < 1e-6
            ):
                continue
            parts[i], parts[j] = body, restored
            del edges[old]
            edges[new] = "native-return"
            break
