"""Generate alternative assignments at crossings, folds and horizontal contacts."""

from itertools import combinations
from math import dist
from statistics import median

from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize, unary_union

from songti.cut.joins.contact_recut import corners_at_contact, neck
from songti.cut.joins.joint_seam import solid
from songti.cut.joins.seam_review import shared_edges, through


def locked_crossing(a, b, ga, gb):
    """Keep through strokes intact, including ordinary four-arm intersections."""
    if not through(a, b):
        return False
    # A single connected intersection is never ours to reassign. Two tangled
    # guides alone are also insufficient: both bodies must be fragmented.
    overlap = a & b
    # A boundary-only contact may accompany disconnected polygonal ink.
    islands = [g for g in getattr(overlap, "geoms", [overlap]) if g.area > 1]
    if len(islands) < 2:
        return True
    for rest in (a - b, b - a):
        if sum(p.area > 1 for p in getattr(rest, "geoms", [rest])) < 3:
            return True
    if min(len(ga), len(gb)) < 2:
        return True
    hits = LineString(ga).intersection(LineString(gb))
    if hits.geom_type != "MultiPoint" or len(hits.geoms) != 2:
        return True
    # A folded stroke may legitimately cross another stroke twice.
    return unary_union(islands).covers(hits)


def junction_partitions(parts, guides, indices, cell):
    group = [parts[i] for i in indices]
    if not all(map(solid, group)) or any(
        locked_crossing(parts[i], parts[j], guides[i], guides[j])
        for i, j in combinations(indices, 2)
    ):
        return
    ink = unary_union(group)
    # Nearly coincident cut edges can enclose a zero-width sliver. Bound
    # the aggregate area, including long, extremely thin interior rings.
    if (
        ink.geom_type == "Polygon"
        and ink.interiors
        and sum(Polygon(r).area for r in ink.interiors) <= 1e-9
    ):
        ink = Polygon(ink.exterior)
    if not solid(ink):
        return
    width = median(2 * p.area / p.length for p in group)
    corners = list(corners_at_contact(ink, cell, cell, 2.65 * width))
    if not 3 <= len(corners) <= 8:
        return
    local = cell.buffer(5 * width)
    edges = []
    for a, b in combinations(corners, 2):
        if not 0.2 * width < dist(a, b) < 3.5 * width:
            continue
        line = LineString([a, b])
        if ink.contains(line):
            edges.append(line)
    # Short joins between concave corners preserve exposed terminals. Solve
    # every cut together: no pair can claim a face already given to another.
    plans = sorted(
        combinations(edges, len(group) - 1),
        key=lambda ls: sum(left_side.length for left_side in ls),
    )
    for lines in plans[:256]:
        if any(a.crosses(b) for a, b in combinations(lines, 2)):
            continue
        faces = list(polygonize(unary_union([ink.boundary, *lines])))
        if len(faces) != len(group) or not all(map(solid, faces)):
            continue
        proposal = list(parts)
        for i in indices:
            old = parts[i]
            candidates = [
                f
                for f in faces
                if f.area > 0.55 * old.area
                and old.intersection(f).area > 0.55 * max(old.area, f.area)
            ]
            if len(candidates) != 1:
                break
            proposal[i] = candidates[0]
            faces.remove(candidates[0])
        else:
            if any(
                (proposal[i] ^ parts[i]).difference(local).area > 0.001
                for i in indices
                if not proposal[i].equals(parts[i])
            ):
                continue
            yield proposal, [list(line.coords) for line in lines]


def conflict_zones(parts, risks):
    """Remember connected overlap clusters before pairwise seam repairs."""
    zones = []
    for risk in risks:
        if risk["rule"] != "非贯穿接触端重叠":
            continue
        i, j = (n - 1 for n in risk["strokes"])
        cell = parts[i] & parts[j]
        if not cell.area:
            continue
        ids = {i, j}
        for group, region in zones.copy():
            if ids & group and cell.distance(region) < 1e-6:
                zones.remove((group, region))
                ids.update(group)
                cell = cell | region
        zones.append((ids, cell))
    return [(tuple(sorted(group)), region) for group, region in zones if 3 <= len(group) <= 4]


def junction_seeds(parts, failed, risks, prior):
    for indices, cell in prior:
        if any(i + 1 in failed for i in indices):
            yield indices, cell
    for risk in risks:
        if risk["rule"] != "非贯穿接触端重叠":
            continue
        i, j = [n - 1 for n in risk["strokes"]]
        a, b = parts[i], parts[j]
        cell = a & b
        if not cell.area:
            continue
        radius = 2 * max(a.area / a.length, b.area / b.length)
        indices = tuple(
            n
            for n, p in enumerate(parts)
            if n in (i, j)
            or (
                n + 1 in failed
                and p.distance(cell) < radius
                and p.intersects(a)
                and p.intersects(b)
            )
        )
        if 3 <= len(indices) <= 4:
            yield indices, cell


def junctions(parts, guides, failed, risks, prior=()):
    seen = set()
    for indices, cell in junction_seeds(parts, failed, risks, prior):
        key = (indices, cell.bounds)
        if key in seen:
            continue
        seen.add(key)
        for proposal, bridges in junction_partitions(parts, guides, indices, cell):
            yield (
                proposal,
                {
                    "rule": "多笔交汇联合切分",
                    "strokes": [i + 1 for i in indices],
                    "bridges": bridges,
                },
            )


def folded_edges(parts, risks):
    for risk in risks:
        if risk["rule"] != "共用切分桥折返":
            continue
        i, j = [n - 1 for n in risk["strokes"]]
        a, b = parts[i], parts[j]
        if not solid(a) or not solid(b) or (a & b).area > 0.001:
            continue
        for line in shared_edges(a, b):
            pts = list(line.simplify(0.01).coords)
            if len(pts) != 3 or line.length < 2 * dist(pts[0], pts[2]):
                continue
            patch = Polygon(line.coords)
            if (
                not patch.is_valid
                or not 0 < patch.area < 0.01 * min(a.area, b.area)
                or not (a | b).covers(patch)
            ):
                continue
            proposal = list(parts)
            if a.covers(patch):
                proposal[i], proposal[j] = a - patch, b | patch
            elif b.covers(patch):
                proposal[i], proposal[j] = a | patch, b - patch
            else:
                continue
            if solid(proposal[i]) and solid(proposal[j]):
                yield (
                    proposal,
                    {
                        "rule": "共用桥消除折返",
                        "strokes": [i + 1, j + 1],
                        "points": [pts[0], pts[2]],
                    },
                )


def horizontal_contacts(parts, checks):
    """Continue a horizontal edge between native notches at the same height."""
    for i, row in enumerate(checks):
        if row["name"] != "横" or row["reason"] not in (
            "局部差异",
            "横缘起伏异常",
            "横缘突变异常",
        ):
            continue
        bar = parts[i]
        if not solid(bar):
            continue
        width = 2 * bar.area / bar.length
        for j, other in enumerate(parts):
            if (
                j == i
                or not solid(other)
                or not bar.intersects(other)
                or (bar & other).area > 0.001
            ):
                continue
            shared = shared_edges(bar, other)
            if not any(
                1 < edge.length < 4 * width and edge.bounds[3] - edge.bounds[1] > 0.1 * width
                for edge in shared
            ):
                continue
            for a, b, line in neck(bar, other, 0.1 * width, 3 * width, 2 * width):
                x, y, X, Y = line.bounds
                if Y - y > 0.01 or not any(edge.distance(line) < 0.01 for edge in shared):
                    continue
                # Require a continuous straight rail on both sides of the bridge.
                rail = LineString([(x - width, y), (X + width, y)])
                if not a.boundary.buffer(0.02).covers(rail) or (bar ^ a).area > width**2:
                    continue
                proposal = list(parts)
                proposal[i], proposal[j] = a, b
                yield (
                    proposal,
                    {
                        "rule": "沿横画笔缘重接",
                        "strokes": [i + 1, j + 1],
                        "points": list(line.coords),
                    },
                )
