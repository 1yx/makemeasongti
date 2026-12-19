"""Independent landmark checks for contours with unequal arm lengths."""

import numpy as np
from shapely.geometry import LineString
from shapely.geometry.polygon import orient
from shapely.ops import linemerge


def wrap(angle):
    return (angle + 180) % 360 - 180


def profile(poly, omit_entry=False):
    p = np.asarray(orient(poly.simplify(0.25), -1).exterior.coords)[:-1]
    v = np.roll(p, -1, axis=0) - p
    tangent = np.degrees(np.arctan2(v[:, 1], v[:, 0]))
    turn = wrap(tangent - np.roll(tangent, 1))
    keep = np.abs(turn) > 36
    if omit_entry:
        # For an initial vertical followed by two turns, ignore both
        # vertices of the entry cut, but keep both corners of the fold.
        top = np.argmax(p[:, 1])
        end = (top + 1) % len(p) if v[top, 0] > 20 else top
        keep[[end - 1, end]] = False
    arc = np.r_[0, np.cumsum(np.linalg.norm(v, axis=1))[:-1]][keep] / poly.length
    return dict(
        corners=np.column_stack([tangent[keep], turn[keep], arc]).tolist(),
        thickness=2 * poly.area / poly.length,
    )


def variants(a, n):
    if len(a) == n:
        yield a
    elif len(a) == n + 1:
        # A small bevel may split a turn. Never discard an acute point.
        for j in np.flatnonzero(abs(a[:, 1]) < 60):
            yield np.delete(a, j, axis=0)


def distance(a, b):
    n = min(len(a), len(b))
    if n < 4 or abs(len(a) - len(b)) > 1:
        return None
    best = None
    for u in variants(a, n):
        for v in variants(b, n):
            # A closed ring can start at any vertex, but cannot reverse.
            aligned = v[(np.arange(n)[:, None] + np.arange(n)) % n]
            diff = aligned - u
            angle = np.abs(wrap(diff[:, :, 0]))
            turn = np.abs(diff[:, :, 1])
            arc = diff[:, :, 2]
            span = abs((np.roll(arc, -1, axis=1) - arc + 0.5) % 1 - 0.5)
            cost = np.column_stack(
                [angle.max(1), turn.max(1), angle.mean(1), span.max(1)]
            )
            ranks = (cost / [35, 50, 12, 0.24]).max(1)
            idx = ranks.argmin()
            if best is None or ranks[idx] < best[0]:
                best = ranks[idx], cost[idx]
    return best


def exposed(poly, ink):
    # The full boundary, before any masking or simplification. Require
    # every unseen interval to be one straight cut through existing ink.
    if not ink.covers(poly) and poly.difference(ink).area > 0.001:
        return 0
    hidden = poly.boundary.difference(ink.boundary.buffer(0.15))
    if hidden.geom_type == "MultiLineString":
        hidden = linemerge(hidden)
    for line in getattr(hidden, "geoms", [hidden]):
        if line.length < 0.5:
            continue
        if line.length > 115 or len(line.simplify(0.25).coords) != 2:
            return 0
    return 1 - hidden.length / poly.length


def evidence(row, body, full, ink, refs, neighbors, *, crossing_angle=False):
    if ink is None or len(refs) < 2 or not all(refs):
        return
    reason = row["reason"]
    form = row["features"][0]
    allowed = {"整体差异", "局部差异"}
    if form == "常规撇折" and row.get("location_error") == "invalid fold spans":
        allowed.add("笔段或覆盖区无法可靠定位")
    if form == "垂竖折弯钩":
        allowed.add("缺少同类样本")
    if form in ("横弧撇", "齐横直折", "齐横弧折"):
        # Only a small outlier in inclination or hook height may use an
        # independent second measure. Never rescue a broken rail or a notch.
        allowed = {"折后倾角异常"} if form == "横弧撇" else {"钩尖高度异常"}
        if crossing_angle and form == "齐横弧折":
            allowed = {"折后倾角异常"}
            if row.get("measurement", {}).get("outliers") != ["折后倾角"]:
                return
        elif form == "齐横弧折" and row.get("measurement", {}).get("outliers") != ["钩尖高度"]:
            return
        if row.get("local", 1) > (0.35 if crossing_angle else 0.3):
            return
    if reason not in allowed or full.geom_type != "Polygon" or full.interiors:
        return
    fraction = exposed(full, ink)
    if fraction < 0.75:
        return
    # A true crossing has two continuing arms on each stroke. A copied
    # terminal patch can match a corner profile but never satisfies this.
    for other in neighbors:
        if not full.intersects(other) or full.intersection(other).area < 1:
            continue
        for arm, mate in ((full, other), (other, full)):
            rest = arm.difference(mate)
            if sum(part.area > 100 for part in getattr(rest, "geoms", [rest])) < 2:
                return
    omit = form == "垂竖折弯钩"
    if omit:
        # The body references do not validate the missing head. Require
        # an exposed straight cap and two downward rails independently.
        pts = np.asarray(orient(full.simplify(0.5), -1).exterior.coords)[:-1]
        j = pts[:, 1].argmax()
        dx, dy = pts[(j + 1) % len(pts)] - pts[j]
        if not (40 < dx < 90 and -0.8 < dy / dx < -0.2):
            return
        # Measure across the rails, regardless of intermediate SVG vertices.
        for depth in (0.5 * dx, dx):
            y = pts[j, 1] + dy - depth
            mid = pts[j, 0] + dx / 2
            section = full.intersection(LineString([(mid - dx, y), (mid + dx, y)]))
            if (
                section.geom_type != "LineString"
                or not 0.7 * dx < section.length < 1.2 * dx
            ):
                return
        if not ink.boundary.buffer(0.15).covers(
            LineString([pts[j], pts[(j + 1) % len(pts)]])
        ):
            return
    a = profile(body, omit)
    thickness = a["thickness"] / np.median([r["thickness"] for r in refs])
    if not 0.68 <= thickness <= 1.28:
        return
    costs = []
    for r in refs:
        trial = distance(np.array(a["corners"]), np.array(r["corners"]))
        if trial is not None:
            costs.append(trial[0])
    costs.sort()
    needed = max(2, (len(refs) + 1) // 2)
    if len(costs) < needed or costs[needed - 1] > 1:
        return
    return dict(
        previous=reason,
        exposed=round(fraction, 4),
        thickness=round(float(thickness), 3),
        corners=len(a["corners"]),
        votes=sum(int(c <= 1) for c in costs),
        deviation=round(float(costs[needed - 1]), 3),
    )
