"""Local pen-width-normalized checks on compound outlines in font coordinates."""

import itertools

import numpy as np
import shapely
from shapely.geometry import LineString

LEGS = {
    "横折": 2,
    "竖折": 2,
    "横折钩": 3,
    "竖折折钩": 4,
    "横折折撇": 4,
    "横折折折钩": 5,
    "竖提": 2,
    "撇折": 2,
    "横折折": 3,
}


def decompose(m, n):
    m = np.array(m, float)
    if (
        m.ndim != 2
        or m.shape[1] != 2
        or not np.isfinite(m).all()
        or len(m) < LEGS[n] + 1
    ):
        raise ValueError("中线短")
    # Locate each turn by splitting the most bent remaining run.
    anchors = [0, len(m) - 1]
    while len(anchors) <= LEGS[n]:
        best = (0, 0)
        for i, j in itertools.pairwise(anchors):
            if j - i < 2:
                continue
            u = m[j] - m[i]
            u /= max(1, np.linalg.norm(u))
            d = abs((m[i + 1 : j] - m[i]) @ np.array([-u[1], u[0]]))
            k = d.argmax()
            best = max(best, (d[k], i + 1 + k))
        if best[0] < 6:
            raise ValueError("转角不明")
        anchors = sorted(anchors + [best[1]])
    return [m[i : j + 1] for i, j in itertools.pairwise(anchors)]


def along(m, f):
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(m, axis=0), axis=1))]
    return np.array([np.interp(s[-1] * f, s, c) for c in m.T]).T


def section(p, m):
    # Follow the median; intersect both sides in local normal direction.
    f = np.linspace(0.22, 0.78, 29)
    a = along(m, f)
    u = along(m, f + 0.12) - along(m, f - 0.12)
    u = u / np.maximum(1, np.linalg.norm(u, axis=1))[:, None]
    normal = u[:, ::-1] * [1, -1]
    ring = np.asarray(p.exterior.coords)
    b = ring[:, None, :] - a
    x = (b * u).sum(2)
    y = (b * normal).sum(2)
    ii, jj = np.where((x[1:] > 0) != (x[:-1] > 0))
    z = y[ii, jj] - x[ii, jj] * (y[ii + 1, jj] - y[ii, jj]) / (
        x[ii + 1, jj] - x[ii, jj]
    )
    r = np.full(len(f), np.inf)
    l = r.copy()
    np.minimum.at(r, jj, np.where(z > 0, z, np.inf))
    np.minimum.at(l, jj, np.where(z <= 0, -z, np.inf))
    return l + r, a, normal, l, r


def local(p, arms, sections):
    # Evidence of a brief deviation bracketed by two sections of the same edge.
    # Use median-derived scales and actual contour (no external font reference).

    xy = np.array(p.exterior.coords)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(xy, axis=0), axis=1))]

    def interp(t):
        return np.stack([np.interp(t % s[-1], s, c) for c in xy.T], axis=-1)

    def norm(v):
        return np.sqrt((v * v).sum(-1))

    peak = 0
    best = None
    for arm, profile in zip(arms, sections, strict=True):
        h = LineString(arm).length
        w, pt, normal, l, r = profile
        width = np.median(w[np.isfinite(w)]) if np.isfinite(w).any() else 0
        if width < 12 or h < width * 1.55:
            continue
        # Anchor scan positions to both rails via section probes, then evaluate
        # distances on the outline by arclength, including unsampled narrow spikes.
        for off in (r, -l):
            ok = np.isfinite(off) & (abs(off) < width * 0.9)
            if ok.sum() < 8:
                continue
            points = pt[ok] + normal[ok] * off[ok, None]
            idx = shapely.line_locate_point(p.exterior, shapely.points(points))
            u = np.unique(
                ((idx[:, None] + np.arange(-0.11, 0.111, 0.04) * width) % s[-1]).ravel()
            )
            cent = interp(u)
            for ratio in (0.32, 0.58, 0.85):
                dist = ratio * width
                a, b = interp(u - dist), interp(u + dist)
                c, d = interp(u - dist - 0.32 * width), interp(u + dist + 0.32 * width)
                vec = b - a
                L = norm(vec)
                vec = vec / np.maximum(0.01, L[:, None])
                perp = vec[:, ::-1] * [1, -1]
                dev = abs(((cent - a) * perp).sum(1))
                valid = (
                    (L > dist * 0.82)
                    & (norm(a - c) > 0.29 * width)
                    & (norm(d - b) > 0.29 * width)
                )
                for delta in (a - c, d - b):
                    valid &= ((vec * delta).sum(1) > 0.30 * width) & (
                        abs((perp * delta).sum(1)) < 0.048 * width
                    )
                dev = np.where(valid, dev / width, 0.0)
                j = dev.argmax()
                if dev[j] > peak:
                    peak = float(dev[j])
                    best = cent[j].tolist()
    return round(peak, 4), best


# Look on the outer side of each turn for a sharp reentrant valley.
def corner(p, arms, sections):
    xy = np.array(p.exterior.coords)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(xy, axis=0), axis=1))]

    def interp(t):
        return np.stack([np.interp(t % s[-1], s, c) for c in xy.T], axis=-1)

    val = 0
    mark = None
    for i, (a, b) in enumerate(itertools.pairwise(arms)):
        o = a[-1]
        u = o - along(a, 0.6)
        u /= max(1, np.linalg.norm(u))
        v = along(b, 0.4) - o
        v /= max(1, np.linalg.norm(v))
        ray = u - v
        ray /= max(0.1, np.linalg.norm(ray))
        widths = [
            profile[0][14]
            for profile in sections[i : i + 2]
            if np.isfinite(profile[0][14])
        ]
        if not widths:
            raise ValueError("折部宽度无法定位")
        w = np.clip(max(widths), 30, 85)
        # Track concavity only in the out-facing sector. Exclude the normal inner angle.
        dense = np.arange(0, s[-1], 2)
        q = interp(dense) - o
        radius = np.linalg.norm(q, axis=1)
        keep = (q @ ray > 0.77 * radius) & (radius < 1.45 * w)
        dense = dense[keep]
        q = q[keep]
        if not len(q):
            continue
        for d in [0.25, 0.42, 0.6]:
            l = interp(dense - d * w) - o
            r = interp(dense + d * w) - o
            gap = np.minimum((l - q) @ ray, (r - q) @ ray)
            tangent = np.array([ray[1], -ray[0]])
            z = np.where((((l - q) @ tangent) * ((r - q) @ tangent) < 0), gap / w, 0.0)
            j = z.argmax()
            if z[j] > val:
                val = float(z[j])
                mark = (q[j] + o).tolist()
    return round(val, 4), mark


def inspect(poly, guide, name):
    arms = decompose(guide, name)
    profiles = [section(poly, a) for a in arms]
    body, at = local(poly, arms, profiles)
    bend, where = corner(poly, arms, profiles)
    return {
        "body": body,
        "body_at": at,
        "bend": bend,
        "bend_at": where,
        "segments": len(arms),
    }


def hook_face(poly, ink, contacts):
    """Test an exposed left-returning tip, without constraining return length.

    A cut into the widening underside exposes a tall face. When the entire
    face is internal to the original ink, check who owns its continuation.
    """
    x, y, X, Y = poly.bounds
    points = np.asarray(poly.exterior.coords)
    end = points[points[:, 1] < y + 0.4 * (Y - y)]
    if len(end) < 3:
        return
    left = end[:, 0].min()
    face = end[abs(end[:, 0] - left) < 0.05, 1]
    if len(face) < 2:
        return
    bottom, top = face.min(), face.max()
    height = top - bottom
    # Measure the descending stem above the return. The line must first
    # extend to the left of that stem to qualify as a hook.
    cross = poly.intersection(
        LineString([(x - 1, y + 0.48 * (Y - y)), (X + 1, y + 0.48 * (Y - y))])
    )
    if cross.geom_type != "LineString" or cross.length < 10 or cross.bounds[0] <= left:
        return
    width = cross.length
    if not 0.1 * width < height < 1.8 * width:
        return
    near = end[(end[:, 0] > left) & (end[:, 0] < left + 0.3 * width)]
    if not poly.boundary.buffer(0.05).covers(LineString([(left, bottom), (left, top)])):
        return
    evidence = {
        "face": float(height),
        "shaft": float(width),
        "tip": [float(left), float(top)],
    }
    if ink is not None:
        probes = shapely.points(
            [[left - 0.5, bottom + t * height] for t in (0.2, 0.5, 0.8)]
        )
        if shapely.contains(ink, probes).all():
            from engine.seam_review import through

            owners = [p for p in contacts or () if shapely.covers(p, probes).all()]
            if any(through(poly, p) for p in owners):
                return evidence
            assigned = bool(owners)
            evidence["error"] = "钩尖归属异常" if assigned else "钩尖缺墨"
    if (
        height > 0.39 * width
        and np.any(abs(near[:, 1] - top) < 0.1 * width)
        and np.any(near[:, 1] < bottom - 0.06 * width)
    ):
        evidence.setdefault("error", "钩尖截面异常")
    return evidence


def reversed_turn(poly):
    """A short detour with two same-way corners around a reversed bend."""
    if poly.geom_type != "Polygon" or poly.is_empty or not poly.is_valid:
        return None
    p = np.asarray(poly.simplify(0.4).exterior.coords)[:-1]
    edges = np.roll(p, -1, axis=0) - p
    h = np.linalg.norm(edges, axis=1)
    a = np.roll(edges, 1, axis=0)
    theta = np.arctan2(
        a[:, 0] * edges[:, 1] - a[:, 1] * edges[:, 0], (a * edges).sum(1)
    )
    width = 2 * poly.area / poly.length
    sharp = np.flatnonzero(abs(theta) > 0.55)
    peaks = []
    for i in sharp:
        for j in sharp:
            if i == j or theta[i] * theta[j] <= 0:
                continue
            idx = np.arange(i, i + (j - i) % len(p)) % len(p)
            if len(idx) < 3 or h[idx].sum() > 1.5 * width:
                continue
            bend = theta[idx[1:]].sum()
            if bend * theta[i] >= 0:
                continue
            peaks.append((abs(bend), theta[i], theta[j], h[idx].sum() / width))
    if peaks:
        angle, start, end, span = max(peaks)
        if angle > 2.2 and max(abs(start), abs(end)) > 1.0:
            return {"turn": round(float(angle), 3), "span": round(float(span), 3)}
    return None
