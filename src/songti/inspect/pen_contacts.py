from itertools import combinations

from shapely.geometry import LineString, Point

PX = 100 / 1024


def check(polys, lines):
    zones = []
    for i, j in combinations(range(len(polys)), 2):
        p, q = polys[i], polys[j]
        if not p.intersects(q):
            continue
        # A filled region projected onto the very end of a path is a
        # contact, not necessarily an intentional full-width crossing.
        joint = p.intersection(q)
        if joint.area * PX**2 < 0.5:
            continue
        x, y = lines[i], lines[j]
        center = joint.centroid
        start = [c.project(center) for c in [x, y]]
        ds = [min(d, c.length - d) * PX for c, d in zip((x, y), start)]
        # Only a single spatial cluster may contribute to a point.
        if min(ds) < 1.25 and (
            joint.geom_type == "Polygon"
            or sum(t.area * PX**2 > 0.04 for t in getattr(joint, "geoms", [])) == 1
        ):
            zones.append([i + 1, j + 1, round(joint.area * PX**2, 2), *[round(v, 2) for v in ds]])
    return zones


def warnings(polys, medians):
    lines = [LineString(m) for m in medians]
    for i, j, area, u, v in check(polys, lines):
        # Require a pixel of shared ink or a pen tip that ventures into
        # the other filled shape. Mere edge contacts are not counted.
        depth = 0.0
        for a, b in ((i, j), (j, i)):
            for pos in [0, -1]:
                p = Point(medians[a - 1][pos])
                region = polys[b - 1]
                if region.contains(p):
                    depth = max(depth, p.distance(region.boundary) * PX)
        if area >= 1 or depth >= 0.25:
            yield dict(
                kind="端部重复用墨",
                strokes=[i, j],
                area=area,
                tip_inset=round(depth, 3),
                distances=[u, v],
            )
