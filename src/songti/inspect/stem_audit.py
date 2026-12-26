"""Check the two incident edges at a projecting tip on a finished stem."""

from math import atan2, degrees, dist

from shapely.geometry import LineString, Point
from shapely.geometry.polygon import orient


def left_spur(stem, neighbors, ink):
    # Walk the finished outline clockwise. Measure the actual shaft below
    # the joint, independent of the pen width and of any transferred guide.
    if stem.geom_type != "Polygon" or stem.is_empty or not stem.is_valid:
        return
    pts = list(orient(stem, sign=-1).exterior.coords)[:-1]
    for j, (x, y) in enumerate(pts):
        u, v = pts[j - 1]
        if abs(u - x) > 0.01 or v >= y:
            continue
        chain = pts[j:] + pts[:j]
        if chain[1][0] >= x:
            continue
        k = 1
        while k + 1 < len(chain) and chain[k + 1][0] < chain[k][0]:
            k += 1
        if k + 1 >= len(chain) or chain[k + 1][0] < x - 0.01:
            continue
        tip, end = chain[k : k + 2]
        before = complex(*chain[k - 1]) - complex(*tip)
        after = complex(*end) - complex(*tip)
        turn = before.conjugate() * after
        angle = degrees(atan2(abs(turn.imag), turn.real))
        if angle >= 60 or not turn:
            continue
        section = (v + y) / 2
        cut = LineString([(x, section), (stem.bounds[2] + 1, section)])
        width = stem.intersection(cut).length
        overhang = x - tip[0]
        if not (
            0 < width <= y - v
            and 0.18 * width < overhang < width
            and abs(tip[1] - y) < width / 2
            and abs(end[1] - y) < width / 2
        ):
            continue
        # One side must be exposed native ink, the return must be an
        # interior seam fully shared with a single non-crossing neighbor.
        exposed = LineString(chain[: k + 1])
        seam = LineString([tip, end])
        if (
            not ink.contains(seam.centroid)
            or exposed.difference(ink.boundary.buffer(0.02)).length > 0.02
        ):
            continue
        for n, other in neighbors:
            if (
                other.is_empty
                or not other.is_valid
                or other.distance(Point(tip)) > 0.01
                or stem.intersection(other).area > 0.01
                or seam.difference(other.boundary.buffer(0.01)).length > 0.01
            ):
                continue
            return {
                "rule": "竖身左缘反向尖角",
                "neighbor": n,
                "point": list(tip),
                "angle": round(angle, 2),
                "projection": round(overhang, 3),
                "width": round(width, 3),
                "seam": round(dist(tip, end), 3),
            }


def stem_risks(names, polys, ink):
    hits = []
    for i, (name, stem) in enumerate(zip(names, polys, strict=True), 1):
        if name != "竖":
            continue
        neighbors = [(j, p) for j, p in enumerate(polys, 1) if i != j]
        hit = left_spur(stem, neighbors, ink)
        if hit:
            hits.append(dict(strokes=[i], **hit))
    return hits
