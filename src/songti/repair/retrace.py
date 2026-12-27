"""Lossless cleanup of straight SVG paths after polygon boolean operations.

Boolean contractions may traverse the same collinear segment in both
directions. Cancel the pair in parameter order. Keep arbitrary short lines
unless they *retrace* the previous segment. No letter, role or stroke
description is used to decide which paths can be changed.
"""

from math import hypot


def trim_return(path):
    if not path.startswith("M ") or "Q" in path or "C" in path or path.count("M") != 1:
        return path, 0
    if not path.rstrip().endswith("Z"):
        return path, 0
    raw = path.strip()[1:-1].strip().split("L")
    if len(raw) < 4:
        return path, 0
    pts = []
    for token in raw:
        try:
            x, y = map(float, token.replace(",", " ").split())
        except ValueError:
            return path, 0
        if not pts or pts[-1][:2] != (x, y):
            pts.append((x, y, token.strip()))
    if pts and pts[-1][:2] == pts[0][:2]:
        pts.pop()
    removed = 0
    discrepancy = 0
    while len(pts) > 3:
        for i, (x, y, _) in enumerate(pts):
            x0, y0, _ = pts[i - 1]
            x1, y1, _ = pts[(i + 1) % len(pts)]
            a, b = x - x0, y - y0
            c, d = x1 - x, y1 - y
            # The reverse path must agree within the numerical error of
            # rounding coordinates to 7 decimals. Never smooth actual cusps.
            det = abs(a * d - b * c)
            if a * c + b * d >= 0 or det > 5.0e-7 * max(hypot(a, b), hypot(c, d)):
                continue
            discrepancy += det * 0.5
            if discrepancy > 0.0002:
                return path, 0
            pts.pop(i)
            if (x0, y0) == (x1, y1):
                pts.pop(i % len(pts))
            removed += 1
            break
        else:
            break
    if len(pts) < 3 or not removed:
        return path, 0
    return "M " + " L ".join(s for _, _, s in pts) + " Z", removed
