"""Corroborate cross-font disagreements without consulting the generator.

The primary comparison and its warnings remain on disk. Reproduce their
specific positions between two independent external fonts before treating
an order or direction discrepancy as a reference difference.
"""

import numpy as np

from songti.inspect.independent import align
from songti.inspect.quad_audit import compare_lines


def mark_features(line):
    coords = np.asarray(line) * [1, -1]
    dist = np.linalg.norm(np.diff(coords, axis=0), axis=1)
    if dist.sum() < 0.01:
        raise ValueError("无长度的参考骨架")
    xy = ((coords[:-1] + coords[1:]) * 0.5 * dist[:, None]).sum(0) / dist.sum()
    return [*xy, *coords.min(axis=0), *coords.max(axis=0)]


def conflicts(pairs, n, m):
    flags = set()
    if n != m:
        flags.add(("count", n, m))
    for p in pairs:
        i, j = p["stroke"], p["ref"]
        if not j:
            continue
        if n == m and i != j:
            flags.add(("order", i, j))
        if p["cos"] < 0 and p["reverse"] + 0.005 < p["forward"]:
            flags.add(("direction", i, j))
    return flags


def dot_change(axes, teaching, i, j, code, refpair):
    """A short falling dot can lean either way in different types.

    Both must run down. The two external sources must oppose in lateral
    inclination at this exact matched position. This does not explain a
    genuine reversal from bottom to top or a different pen number.
    """
    if (
        i != j
        or code[i - 1] != "4"
        or len(code) != len(teaching)
        or refpair.get("ref") != j
        or refpair["forward"] > 0.25
        or refpair.get("margin", -1) < 0
    ):
        return
    a = np.subtract(axes[i - 1][-1], axes[i - 1][0])
    b = np.subtract(teaching[j - 1][-1], teaching[j - 1][0])
    if a[1] >= -16 or b[1] >= -16 or a[0] * b[0] >= 0:
        return
    x, y = a / np.linalg.norm(a), b / np.linalg.norm(b)
    if min(abs(x[0]), abs(y[0])) < 0.35 or x @ y > 0.5:
        return
    return dict(stroke=i, other=j, standard=a.round(2).tolist(), teaching=b.round(2).tolist())


def replay(shot, teaching, axes, canonical, code):
    """Preserve the exact warning stroke pair even for reverse directions.

    A reference count mismatch is an objective difference. Account for
    the unmatched exterior strokes and require the other font to reproduce
    the complete same-code motion, never use a partial stroke count.
    """
    n, m = len(code), len(teaching)
    if (
        not n
        or not m
        or len(axes) != n
        or shot.get("kai_patch_mismatch")
        or shot.get("strokes") != n
        or shot.get("ref_count") != m
        or len(shot.get("pairs", ())) != n
        or len(canonical) != n
    ):
        return
    if not all(
        p["stroke"] == i == p["ref"]
        and p["cos"] >= 0.4
        and p["forward"] <= 0.22
        and p["reverse"] > p["forward"]
        for i, p in enumerate(canonical, 1)
    ):
        return
    delta = conflicts(shot["pairs"], n, m)
    if not delta:
        return
    check = compare_lines(axes, teaching)
    reference_delta = conflicts(check, n, m)
    if reference_delta - delta:
        return
    angles = []
    for reason, i, j in delta - reference_delta:
        if reason != "direction":
            return
        measured = dot_change(axes, teaching, i, j, code, check[i - 1])
        if not measured:
            return
        angles.append(measured)
    matched = {p["ref"] for p in check if p["ref"]}
    rest = [p["stroke"] for p in check if not p.get("ref")]
    outside = sorted(set(range(1, m + 1)) - matched)
    return dict(
        kind="两套外部轨迹复现同一分歧",
        differences=sorted(delta),
        reference_only=outside,
        standard_only=rest,
        external_pairs=check,
        standard_pairs=canonical,
        dot_angles=angles,
    )


def layout(shot, teaching, axes, strokes, paths, paper, original, parts, kai):
    """Test a silhouette warning against extents of *every* submitted pen.

    The shape comparison thickens strokes to a constant width. It can
    relocate a mouth or merge narrow counters. Check the complete raw
    outline against the original and the positions of the individual pens
    against a second font. Non-silhouette warnings must stay intact.
    """
    n = len(strokes)
    if (
        not n
        or not kai
        or not shot.get("shape")
        or shot.get("invalid")
        or shot.get("frame_gaps")
        or shot.get("retraced")
        or shot.get("outside")
        or any(e["gap"] >= 145 for e in shot["extents"])
        or len(shot["pairs"]) != n
        or n != len(teaching)
        or n != len(axes)
        or any(
            p["stroke"] != p["ref"] or p["cos"] < 0.4 or p["forward"] >= p["reverse"]
            for p in shot["pairs"]
        )
    ):
        return
    # No crop, dilation or font registration can excuse missing original
    # ink. Use a vector union in addition to the two browser views.
    from shapely.ops import unary_union

    error = unary_union(parts).symmetric_difference(original).area * (100 / 1024) ** 2
    if error >= 0.5:
        return
    # Pairing a centerline with the right glyph is insufficient when one
    # side of that pen differs from the submitted shape by over a full nib.
    far = max(s.hausdorff_distance(axis) * 100 / 1024 for s, axis in zip(parts, paths))
    if not np.isfinite(far) or far > 11:
        return
    actual = align(strokes)
    remote = align([mark_features(a) for a in axes])
    centers = np.linalg.norm(actual[:, :2] - remote[:, :2], axis=1)
    bounds = np.max(abs(actual[:, 2:] - remote[:, 2:]), axis=1)
    if centers.max() > 0.18 or bounds.max() > 0.25:
        return
    return dict(
        kind="原墨并集与另一字体逐笔框对照",
        area_px2=round(error, 5),
        far_px=round(far, 3),
        paper_page=paper,
        center_errors=centers.round(4).tolist(),
        bounds_errors=bounds.round(4).tolist(),
        heiti=shot["shape"],
        wenkai=kai,
    )


def trunk(line):
    """Locate the straight shaft by interpolation, independent of sampling.

    A short vertical ending in a long leftward hook may have only one
    stored point in the middle of the shaft. Evaluate its full upper 3/4.
    """
    pts = np.asarray(line, float)
    bottom = pts[:, 1].argmin()
    height = pts[0, 1] - pts[bottom, 1]
    if not 0 < bottom < len(pts) - 1 or height <= 0:
        return
    y = pts[0, 1] - 0.75 * height
    i = np.flatnonzero(pts[:, 1] <= y)[0]
    a, b = pts[i - 1 : i + 1]
    out = np.vstack([pts[:i], a + (b - a) * (y - a[1]) / (b[1] - a[1])])
    if np.max(np.diff(out[:, 1])) > 1:
        return
    return out


def steep_support(line, a, b, j):
    """Independent rising terminals in two comparison fonts.

    The foot of a water radical can be long and bulbous in a Ming face
    and very short in a handwritten face. Measure direction along the
    last half of the ascent to exclude a short initial serif.
    """
    from shapely.geometry import LineString

    def rise(xy):
        path = LineString(xy)
        p = path.interpolate(0.5, normalized=True)
        dx, dy = xy[-1][0] - p.x, xy[-1][1] - p.y
        if min(dx, dy) <= 0 or dy < dx * 0.35 or dy < 24:
            return
        return np.array([dx, dy]) / np.hypot(dx, dy)

    vectors = [rise(m) for m in (line, a, b)]
    if any(v is None for v in vectors):
        return
    similarities = [float(vectors[0] @ v) for v in vectors[1:]]
    if min(similarities) < 0.78:
        return
    return dict(
        kind="两套参照的提锋上行",
        stroke=j,
        directions=[v.round(4).tolist() for v in vectors],
        cosine=[round(c, 4) for c in similarities],
    )
