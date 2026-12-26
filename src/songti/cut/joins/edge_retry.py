"""Find local continuity failures after ownership repairs, before serialization."""

from songti.cut.features.shape_guard import detours
from songti.cut.joins.crossings import continuous_at
from songti.cut.joins.outline_ops import cut, good
from songti.cut.joins.overlap import complete


def edge_failures(ps):
    failed = set()
    for i, p in enumerate(ps):
        if not good(p):
            continue
        for j, q in enumerate(ps[:i]):
            if not good(q) or not p.intersects(q):
                continue
            common = p.intersection(q)
            for cell in getattr(common, "geoms", [common]):
                if cell.geom_type != "Polygon" or cell.area < 100:
                    continue
                # Require the four alternating edges of a genuine crossing.
                if complete(cell, p, q, good, check_edges=False) and not complete(cell, p, q, good):
                    failed.update((i + 1, j + 1))
        for hit in detours(p):
            parts = cut(p, *hit["seam"])
            if len(parts) != 2:
                continue
            tab, body = sorted(parts, key=lambda x: x.area)
            if tab.area < 180 or not good(body):
                continue
            if not all(continuous_at(body.exterior, a) for a in hit["seam"]):
                continue
            # A tab may end at a neighbouring stroke, or just across a bar
            # from its continuation. Never flag an isolated serif.
            touching = [
                j
                for j, q in enumerate(ps)
                if j != i
                and good(q)
                and (
                    tab.boundary.intersection(q.boundary).length > 16
                    or tab.intersection(q).area > 180
                )
            ]
            if not touching:
                continue
            if all(continuous_at(p.exterior, a) for a in hit["seam"]):
                continue
            if hit["depth"] < 55 and tab.area < 0.015 * p.area:
                continue
            failed.add(i + 1)
            failed.update(j + 1 for j in touching)
            if hit["depth"] > 55:
                failed.update(
                    j + 1
                    for j, q in enumerate(ps)
                    if j != i and tab.distance(q) < 45 and q.distance(body) > 45
                )
    return failed
