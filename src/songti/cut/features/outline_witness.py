"""Verify the turn sequence against unmasked outlines of the same five-axis class."""

from functools import lru_cache
from itertools import islice

import numpy as np

from songti.cut.features import corner_profile
from songti.cut.joins import seam_review
from songti.cut.library import active_library
from songti.geometry import parse, shape


@lru_cache(maxsize=4)
def index(outline):
    from collections import defaultdict

    groups = defaultdict(list)
    for c, vs in outline.vectors.items():
        for i, v in enumerate(vs):
            if v:
                groups[tuple(v)].append((c, i))
    return groups


@lru_cache(maxsize=8192)
def profile(c, i):
    from songti.cut.retrieval import transfer

    g = shape(parse(transfer.glyph(c)["strokes"][i]))
    if g.geom_type != "Polygon" or g.is_empty or g.interiors:
        return
    return corner_profile.profile(g)


def support(k, row, g, ink, outline, *, seated=False):
    from songti.cut.retrieval import transfer

    v = row.get("features")
    if (
        not v
        or not row["reason"]
        or row.get("ownership_check")
        or row.get("segment_error")
        or not (row["reason"] in seam_review.SOFT or row.get("measurement", {}).get("outliers"))
    ):
        return
    exposed = corner_profile.exposed(g, ink)
    if seated:
        # The straight interval spans both a through shaft and the head
        # of a neighboring stroke. Its length is not one stroke width.
        cuts = seam_review.intervals(g, ink)
        if any(len(cut.simplify(0.25).coords) != 2 for cut in cuts):
            return
        exposed = 1 - sum(cut.length for cut in cuts) / g.length
        if exposed < 0.88:
            return
    if exposed < 0.76:
        return
    ref = corner_profile.profile(g)
    a = np.asarray(ref["corners"])
    if len(a) < 4:
        return
    hits = {}
    candidates = (pair for pair in index(outline)[tuple(v)] if pair[0] != k)
    for c, i in islice(candidates, 128):
        if (
            c in hits
            or active_library().templates[c]["kind"] == "recursive-quad"
            or transfer.seq(c)[i][0] != row["name"]
        ):
            continue
        p = profile(c, i)
        if not p or not 0.81 * p["thickness"] < ref["thickness"] < 1.19 * p["thickness"]:
            continue
        result = corner_profile.distance(a, np.asarray(p["corners"]))
        if result and result[0] < 0.78:
            hits[c] = [i + 1, round(float(result[0]), 4)]
            if len(hits) >= 3:
                return {
                    "previous": row["reason"],
                    "exposure": round(exposed, 4),
                    "landmarks": hits,
                }
