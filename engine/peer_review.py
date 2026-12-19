"""Corroborate atypical proportions against independent human outlines."""

import itertools

import numpy as np
from shapely.geometry import Polygon

from engine import seam_review
from engine.covered_spurs import tips
from engine.shape_guard import detours, encode


def consensus(k, row, g, ink, others, bank, vectors, *, local=None):
    name = row["name"]
    vec = row.get("features")
    if (
        name not in bank
        or not vec
        or row.get("segment_error")
        or row.get("ownership_check")
        or not (
            local
            or row["reason"] in seam_review.SOFT
            or row.get("measurement", {}).get("outliers")
        )
        or g.geom_type != "Polygon"
        or g.is_empty
        or g.interiors
        or not g.is_valid
    ):
        return
    if (
        any(detours(g))
        or next(tips(g.simplify(0.25), Polygon(), limit=200), None) is not None
    ):
        return
    seams = seam_review.intervals(g, ink)
    exposure = 1 - sum(l.length for l in seams) / g.length
    # A short rail through two uprights, or a small dot under a bar,
    # loses a large fraction of its boundary at otherwise plain contacts.
    # Require independent five-axis references with much tighter fit.
    compact = (
        name == "横"
        and row["reason"] == "局部差异"
        and len(seams) == 4
        and row["whole"] <= row["limits"][0]
        and exposure > 0.68
        and sum(seam_review.through(g, q) for q in others if g.intersects(q)) == 2
    ) or (
        name == "点"
        and row["reason"] == "整体差异"
        and len(seams) == 1
        and exposure > 0.75
        and seams[0].bounds[1] == seams[0].bounds[3] == g.bounds[3]
        and g.area > 0.9 * g.convex_hull.area
    )
    if (not compact and exposure < 0.8) or any(
        l.length > 150 or len(l.simplify(0.75).coords) > 3 for l in seams
    ):
        return
    if any(
        g.intersection(q).area > 1 and not seam_review.through(g, q) for q in others
    ):
        return
    if local and ("parallel_repetitions" in local or local.get("matched_counter")):
        return {"previous": row["reason"], **local}
    chars, slots, images, aspects, area = bank[name]
    img, aspect = encode(g)
    img = img.astype(np.float32) / 255
    score = np.abs(images - img).sum(1) / (area + img.sum() + 1e-6) + 0.1 * np.abs(
        aspects - aspect
    )
    support = {}
    for i in np.argsort(score):
        if score[i] > 0.16:
            break
        c = chars[i]
        if c == k or c in support or c not in vectors:
            continue
        label = vectors[c][slots[i] - 1]
        if not label or label[0] != vec[0] or (compact and label != vec):
            continue
        support[c] = [int(slots[i]), round(float(score[i]), 4)]
        if len(support) == 3:
            break
    if len(support) < 3:
        return
    dist = np.mean([v[1] for v in support.values()])
    if compact and (dist > 0.08 or max(v[1] for v in support.values()) > 0.10):
        return
    if dist > (0.135 if exposure > 0.92 else 0.095):
        return
    return {
        "previous": row["reason"],
        "peers": support,
        **(local or {}),
        "exposure": round(exposure, 4),
    }


def excursions(parts, names=None):
    """A shared bump between continuous rails needs an ownership decision."""
    from engine.joint_seam import solid
    from engine.region_retry import patch_edges

    for i, g in enumerate(parts):
        if not solid(g):
            continue
        for _, patch in patch_edges(g):
            if patch.area < 4:
                continue
            for j, q in enumerate(parts):
                # A full rising arm meeting a dot at its narrow end is part
                # of a turn. Removing it would leave only the upright.
                if names and names[i] == "竖提" and names[j] == "点" and not q.is_empty:
                    x, y, X, Y = patch.bounds
                    seam = patch.boundary.intersection(q.boundary)
                    if (
                        X == g.bounds[2]
                        and X - x > 90
                        and Y - y > 60
                        and 10 < seam.length < 35
                        and seam.bounds[0] > X - 16
                        and seam.bounds[3] == Y
                        and Y < g.bounds[1] + 0.35 * (g.bounds[3] - g.bounds[1])
                    ):
                        continue
                if (
                    i != j
                    and q.boundary is not None
                    and patch.boundary.intersection(q.boundary).length > 1
                ):
                    yield {"strokes": [i + 1, j + 1], "rule": "共边笔缘局部折返"}


def branches(parts, rows):
    """A straight stem cannot grow a side arm, nor a flat sweep a vertical tab."""
    from engine.width_transition import band

    for i, (g, row) in enumerate(zip(parts, rows, strict=True)):
        vec = row.get("features")
        if not vec or g.is_empty or g.geom_type != "Polygon":
            continue
        x, y, X, Y = g.bounds
        if row["name"] == "竖" and vec[0] in ("垂竖", "变宽垂竖"):
            rails = band(g, 1)
            if rails:
                lo, hi = rails
                if max(lo - x, X - hi) > 0.85 * (hi - lo):
                    yield {"strokes": [i + 1], "rule": "竖身侧向分支"}
        if row["name"] == "平撇" and X - x > 2 * (Y - y):
            points = list(g.simplify(0.1).exterior.coords)
            for a, b in itertools.pairwise(points):
                if (
                    abs(a[0] - b[0]) < 0.1
                    and abs(a[1] - b[1]) > 0.35 * (Y - y)
                    and x + 0.2 * (X - x) < a[0] < X - 0.2 * (X - x)
                ):
                    yield {"strokes": [i + 1], "rule": "平撇中段竖向分支"}
                    break


def terminal_fit(row, g, ink, others):
    """Separate a clipped terminal face from an abnormal turn in the shaft."""
    reasons = {"收笔切面过斜": False, "头部切面异常": True}
    if (
        row["reason"] not in reasons
        or row["name"] != "撇"
        or row.get("segment_error")
        or not row.get("limits")
        or row.get("samples", 0) < 2
        or row["whole"] > row["limits"][0]
        or row["local"] > row["limits"][1]
    ):
        return
    seams = seam_review.intervals(g, ink)
    if len(seams) != 1:
        return
    cut = seams[0]
    if cut.length > 0.085 * g.length or len(cut.simplify(0.25).coords) != 2:
        return
    x, y, X, Y = g.bounds
    if reasons[row["reason"]]:
        if cut.bounds[0] < X - 0.18 * (X - x) or cut.bounds[1] < Y - 0.22 * (Y - y):
            return
    elif cut.bounds[2] > x + 0.18 * (X - x) or cut.bounds[3] > y + 0.22 * (Y - y):
        return
    if any(g.intersection(q).area > 0.001 for q in others):
        return
    if (
        sum(
            q.boundary.buffer(0.2).covers(cut) for q in others if q.boundary is not None
        )
        != 1
    ):
        return
    return {
        "previous": row["reason"],
        "exposure": round(1 - cut.length / g.length, 4),
        "cut": round(cut.length, 3),
    }


def local_proportions(i, parts, checks, ink):
    """Independent measurements within the same glyph, before peer confirmation."""
    from shapely.affinity import translate

    from engine.width_transition import band

    row, g = checks[i], parts[i]
    reason = row["reason"]
    if reason == "局部差异" and row.get("limits") and row["whole"] <= row["limits"][0]:
        # Repeated silhouettes on the same line, allowing translation only.
        if sum(p.length for p in seam_review.intervals(g, ink)) > 0.02 * g.length:
            return
        hits = []
        for j, other in enumerate(checks):
            if (
                j == i
                or other["reason"]
                or other.get("peer_check")
                or other["name"] != row["name"]
                or other.get("features") != row.get("features")
            ):
                continue
            q = parts[j]
            if (
                q.is_empty
                or abs(g.centroid.y - q.centroid.y) > 0.08 * (g.bounds[3] - g.bounds[1])
                or not g.disjoint(q)
            ):
                continue
            aligned = translate(
                q, g.centroid.x - q.centroid.x, g.centroid.y - q.centroid.y
            )
            if aligned.intersection(g).area >= 0.85 * aligned.union(g).area:
                hits.append(j + 1)
        if len(hits) >= 2:
            return {"parallel_repetitions": hits}
    if (reason, row["name"]) not in {
        ("笔身粗细异常", "竖钩"),
        ("折后粗细异常", "横折钩"),
        ("头部回收弧深异常", "竖"),
    }:
        return
    rails = band(g, 1)
    if not rails:
        return
    x, X = rails
    width = X - x
    if reason == "头部回收弧深异常":
        if row.get("features", [])[1:4] != ["弧", "有", "有"]:
            return
        # The return curve must remain entirely on the native exterior.
        from shapely.geometry import box

        shoulder = g.boundary.intersection(
            box(X + 0.1, g.bounds[3] - width, g.bounds[2] + 1, g.bounds[3] + 1)
        )
        if (
            shoulder.length < width * 0.6
            or shoulder.difference(ink.boundary.buffer(0.01)).length > 0.01
        ):
            return
    hits = []
    for j, other in enumerate(checks):
        if (
            j == i
            or other["name"] != "竖"
            or other["reason"]
            or other.get("peer_check")
            or not other.get("widths")
        ):
            continue
        if abs(other["widths"][0] - width) < 0.05 * width:
            hits.append(j + 1)
    if reason == "折后粗细异常":
        # Compare a straight fold to its own counter stems only. Check the
        # entire shaft, not just the width at the two rail endpoints.
        from shapely.geometry import box

        outliers = row.get("measurement", {}).get("outliers")
        if not outliers or set(outliers) - {"折后粗细", "末段粗细"}:
            return
        h = band(g, 0)
        if not h or len(hits) < 2 or h[0] - g.bounds[1] < 4 * width:
            return
        if not g.covers(box(x, g.bounds[1] + 2 * width, X, h[0] - width)):
            return
        if not all(
            g.bounds[0] - width * 1.5 < parts[j - 1].centroid.x < x
            and abs(parts[j - 1].bounds[3] - h[0]) < 3 * width
            for j in hits
        ):
            return
        return {"native_width": width, "parallel_stems": hits, "matched_counter": True}
    if reason == "笔身粗细异常" and row["name"] == "竖钩":
        for j, other in enumerate(checks):
            if (
                other["name"] not in ("撇", "横折钩")
                or other["reason"]
                or other.get("peer_check")
            ):
                continue
            q = parts[j]
            v = band(q, 1)
            if v and abs(v[1] - v[0] - width) < 0.05 * width:
                hits.append(j + 1)
    if len(hits) >= (2 if reason == "笔身粗细异常" else 1):
        return {"native_width": width, "parallel_stems": hits}
