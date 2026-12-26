"""Measure the exposed boundary beyond the registration cuts, in font units."""

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import unary_union

from songti.cut.features.contour_model import sections


def parts(geometry):
    if geometry.is_empty:
        return
    if geometry.geom_type == "LineString":
        yield geometry
    else:
        for child in getattr(geometry, "geoms", ()):
            yield from parts(child)


def stem_head(poly, edges, mask, values):
    # The diagonal seam can end below the registration cut. Locate the
    # shaft independently, then anchor the serif at the right shaft edge.
    x, y, X, Y = poly.bounds
    _, right = sections(
        np.asarray(poly.exterior.coords), 1, y + (Y - y) * np.linspace(0.35, 0.65, 15)
    )
    tip = max(pt[0] for edge in edges for pt in edge.coords)
    reach = tip - right
    if reach <= 2:
        # A visible flat top meeting the shaft is positive evidence of no
        # projection. The same cannot be inferred behind a shared seam.
        if mask is None and Y - max(e.bounds[3] for e in edges) < 0.1:
            values["头部右伸"] = 0
        return
    values["头部右伸"] = reach
    # A horizontal may share the whole return. Its cut still defines
    # the class, but shared edges must not train exposed-edge tolerances.
    shared = False
    lower = []
    for u in (0.1, 0.5, 0.9):
        pos = right + u * reach
        cut = poly.intersection(LineString([(pos, y - 1), (pos, Y + 1)]))
        top = max(parts(cut), key=lambda line: line.bounds[3], default=None)
        if top is None:
            return
        point = Point(pos, top.bounds[1])
        if mask is not None and mask.intersects(point):
            shared = True
        elif min(edge.distance(point) for edge in edges) > 0.1:
            return
        lower.append(point.y)
    sag = (lower[0] + lower[2]) / 2 - lower[1]
    if shared:
        values["头部接缝弧深"] = sag
    else:
        values["头部回收高度"] = lower[2] - lower[0]
        values["头部回收弧深"] = sag


def measure(poly, body, cuts, vec, neighbors=None):
    """Separate the two caps and remove only ink shared with other strokes."""
    if not cuts:
        return {}, []
    # Use the original boundary. Never score an artificial registration edge.
    caps = poly.boundary.difference(body.buffer(0.01))
    contacts = [p for p in neighbors or () if not p.is_empty and p.distance(caps) < 0.5]
    mask = unary_union(contacts).buffer(0.5) if contacts else None
    faces = [LineString(cut) for cut in cuts]
    by_face = [[] for _ in faces]
    for arc in parts(caps):
        idx = min(range(len(faces)), key=lambda i: faces[i].distance(arc))
        exposed = arc.difference(mask) if mask is not None else arc
        by_face[idx].extend(edge for edge in parts(exposed) if edge.length > 1)
    values, segments = {}, []
    ends = [s for s, flag in zip(("头部", "尾部"), vec[3:]) if flag == "有"]
    for end, cut, edges in zip(ends, cuts, by_face, strict=True):
        if not edges:
            continue
        points = np.vstack([np.asarray(e.coords) for e in edges])
        segments.extend(np.round(e.coords, 2).tolist() for e in edges)
        if vec[0] == "垂竖" and end == "头部":
            stem_head(poly, edges, mask, values)
            continue
        # Express the remaining boundary in the local cross-section frame.
        # The cut's direction is stable for both ends (normal to the guide).
        a, b = np.asarray(cut)
        width = np.linalg.norm(b - a)
        if width < 1:
            continue
        offsets = (points - a) @ ((b - a) / width)
        values[end + "两侧外伸"] = max(0, -offsets.min(), offsets.max() - width)
    return {k: round(float(v), 2) for k, v in values.items()}, segments


def fit(records):
    result = {}
    for key in sorted({k for row in records for k in row}):
        if key == "头部接缝弧深":
            continue
        samples = [row[key] for row in records if key in row]
        if len(samples) < 2:
            continue
        mid = np.median(samples)
        # Allow about a third of a horizontal thickness for extension,
        # and a full thickness for oblique cross-sections on other strokes.
        floor = {"头部右伸": 10, "头部回收高度": 7, "头部回收弧深": 2}.get(key, 30)
        spread = max(floor, 4 * np.median(np.abs(np.array(samples) - mid)))
        result[key] = [round(float(v), 2) for v in (mid, mid - spread, mid + spread)]
    return result


def check(values, model, vec):
    if "头部右伸" in values:
        # Same chord and tolerance as verticalHead in stroke-landmarks.mjs.
        sag = values.get("头部回收弧深", values.get("头部接缝弧深"))
        if values["头部右伸"] <= 2:
            observed = "无"
        elif sag is None:
            return "头部回收边无法定位"
        else:
            observed = "弧" if sag > 0.6 else "直"
        if observed != vec[1]:
            return "头部衬线形态不符"
    for key, value in values.items():
        if key in model:
            _, low, high = model[key]
            if not low <= value <= high:
                return key + "异常"
    return ""
