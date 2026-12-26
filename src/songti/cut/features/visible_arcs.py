"""Open, oriented runs of original boundary between one or two clipping chords."""

import numpy as np
from shapely.geometry import Polygon
from shapely.geometry.polygon import orient


def runs(poly, cuts):
    """Locate both ends before registration, which preserves vertex order."""
    p = np.asarray(orient(poly, sign=1).exterior.coords)[:-1]
    seams = []
    for cut in cuts:
        a, b = np.asarray(cut)
        for u, v in ((a, b), (b, a)):
            i = int(np.linalg.norm(p - u, axis=1).argmin())
            j = int(np.linalg.norm(p - v, axis=1).argmin())
            # A clipping line can contain redundant collinear vertices.
            path = p[np.arange(i, i + (j - i) % len(p) + 1) % len(p)]
            if (
                i != j
                and np.linalg.norm(path[0] - u) < 1e-5
                and np.linalg.norm(path[-1] - v) < 1e-5
                and np.linalg.norm(np.diff(path, axis=0), axis=1).sum()
                <= np.linalg.norm(v - u) + 1e-5
            ):
                seams.append((i, j))
                break
        else:
            raise ValueError("cannot locate clipping chord")
    return [(end, seams[(i + 1) % len(seams)][0]) for i, (_, end) in enumerate(seams)]


def vertices(points, run):
    i, j = run
    return points[np.arange(i, i + (j - i) % len(points) + 1) % len(points)]


def sample(points, n):
    arc = np.r_[0, np.linalg.norm(np.diff(points, axis=0), axis=1).cumsum()]
    if arc[-1] < 1e-6:
        raise ValueError("missing visible arc")
    t = np.linspace(0, arc[-1], n)
    return np.column_stack([np.interp(t, arc, x) for x in points.T])


def nearest(a, b):
    # Search within this arc only. No wrap around an artificial cap.
    radius = len(a) // 12
    ids = np.clip(np.arange(len(a))[:, None] + np.arange(-radius, radius + 1), 0, len(a) - 1)
    delta = b[ids] - a[:, None]
    d = np.einsum("ijk,ijk->ij", delta, delta)
    j = np.arange(len(a)), d.argmin(1)
    return ids[j], np.sqrt(d[j])


def fit(samples, count, floor, radius):
    n = len(samples[0][2]) if len(samples[0]) == 3 else 0
    if n not in (1, 2) or any(len(s) != 3 or len(s[2]) != n for s in samples):
        raise ValueError("inconsistent visible arcs")
    centers, bands, families = [], [], []
    for k in range(n):
        arcs = [sample(vertices(p, runs[k]), count // n) for p, _, runs in samples]
        center = np.median(arcs, axis=0)
        # Refine point correspondence on the same arm. Preserve its ends
        # and do not pull in vertices from across the clipped seam.
        matched = np.median([a[nearest(center, a)[0]] for a in arcs], axis=0)
        matched[[0, -1]] = center[[0, -1]]
        center = sample(matched, count // n)
        centers.append(center)
        families.append(arcs)
    # Separate arms may cross after taking coordinate medians. Blend
    # towards a central valid sample, keeping the cut indices fixed.
    ring = np.vstack(centers)

    def valid(p):
        return Polygon(p).is_valid and Polygon(p.round(1)).is_valid

    if not valid(ring):
        candidates = [np.vstack(parts) for parts in zip(*families)]
        candidates.sort(key=lambda p: np.sum((p - ring) ** 2))
        for alpha in (0.875, 0.75, 0.5, 0.25, 0.125):
            trial = next(
                (q for p in candidates if valid(q := alpha * ring + (1 - alpha) * p)), None
            )
            if trial is not None:
                centers = np.split(trial, n)
                break
        else:
            raise ValueError("unstable visible arcs")
    for center, arcs in zip(centers, families):
        distances = np.array([nearest(center, c)[1] for c in arcs])
        med = np.median(distances, axis=0)
        mad = np.median(abs(distances - med), axis=0)
        band = np.maximum(floor, med + 2.5 * 1.4826 * mad)
        bands.append(
            np.lib.stride_tricks.sliding_window_view(
                np.pad(band, radius, mode="edge"), 2 * radius + 1
            ).max(axis=1)
        )
    return np.vstack(centers), np.concatenate(bands), n


def comparable(ids):
    # A run clamped to the other arc's endpoint has no counterpart
    # beyond that cut. Only drop contiguous endpoint runs, never a
    # mismatch inside the visible edge. Keep the search radius bounded.
    keep = np.ones(len(ids), dtype=bool)
    for arr, mask, end in ((ids, keep, 0), (ids[::-1], keep[::-1], len(ids) - 1)):
        length = int(np.argmax(arr != end))
        if length > 1:
            mask[: min(length - 1, len(ids) // 12)] = False
    return keep


def residual(center, band, record, n, floor, window):
    if len(record) != 3 or len(record[2]) != n:
        raise ValueError("inconsistent visible arcs")
    errors, peaks = [], []
    for ref, allowance, run in zip(np.split(center, n), np.split(band, n), record[2]):
        c = sample(vertices(record[0], run), len(ref))
        j, d = nearest(c, ref)
        reverse, back = nearest(ref, c)
        scale = np.sqrt(np.maximum(1, allowance / floor))
        forward_error = np.where(comparable(j), (d - allowance[j]) / scale[j], np.nan)
        backward_error = np.where(comparable(reverse), (back - allowance) / scale, np.nan)
        excess = np.maximum(0, np.fmax(forward_error, backward_error))
        excess = excess[np.isfinite(excess)]
        errors.append(excess)
        peaks.append(np.convolve(excess, np.ones(window) / window, mode="valid").max())
    return float(np.mean(np.concatenate(errors))), float(max(peaks))
