"""Recheck serialized output, independent of the template and repair logs."""

import json
import os
import sys
from itertools import pairwise
from pathlib import Path

from outline_gate import OutlineGate
from outlines import parse, shape
from ownership import inspect
from seam_review import contact_risks
from shape_guard import apply_shape_verdict, main_parts
from shapely.geometry import LineString
from shapely.geometry.polygon import orient
from ti_checks import apply_ti_checks

from engine import segment_checks
from engine.native_evidence import native_fold_foot
from engine.pie_audit import inspect_turn
from engine.stem_audit import stem_risks
from engine.crossing_audit import crossing_risks


def covered_fold(p, median, ink, neighbors):
    """Prove a clipped right-angle shoulder on the serialized glyph.

    Starting at the inside elbow, trace both rails, the rising shoulder,
    the shared diagonal and the descending stem. The diagonal may consume
    part of the outer stem, but cannot cut into the inside elbow.
    """

    if (
        p.geom_type != "Polygon"
        or p.is_empty
        or p.interiors
        or not p.is_valid
        or not ink.is_valid
        or median is None
        or len(median) < 3
        or p.difference(ink).area > 0.001
    ):
        return
    if any(p.intersection(q).area > 0.001 for q in neighbors):
        return
    ring = list(orient(p.simplify(0.001), -1).exterior.coords)[:-1]
    if len(ring) < 8:
        return
    # Remove only the arbitrary SVG closing vertex on a straight rail.
    if len(LineString([ring[-1], ring[0], ring[1]]).simplify(0.001).coords) == 2:
        ring.pop(0)
    for i, (a, lo) in enumerate(ring):
        pts = ring[i:] + ring[:i]
        if len(pts) < 8:
            return
        _, left, head, shoulder, peak, joint, foot = pts[:7]
        hi, b = head[1], joint[0]
        h, w = hi - lo, b - a
        if not (
            h > 0
            and 1.7 * h < w < 2.5 * h
            and left[1] == lo
            and shoulder[1] == hi
            and left[0] == p.bounds[0]
            and abs(left[0] - head[0]) < h
            and shoulder[0] - head[0] > w
            and a - h < shoulder[0] <= a
            and peak[1] == p.bounds[3]
            and hi < peak[1] < hi + h
            and shoulder[0] < peak[0] < a + w / 2
            and b == p.bounds[2] == foot[0]
            and lo - w < joint[1] <= lo
            and joint[1] - foot[1] > w
            and pts[-1] == (a, p.bounds[1])
        ):
            continue
        seam = LineString([peak, joint])
        if not 0.5 < (peak[1] - joint[1]) / (b - peak[0]) < 1.6:
            continue
        # Require a real neighboring stroke above the cut, on the opposite
        # side for the full span. A gap or a thin missing wedge is not cover.
        if not any(
            q.bounds[3] > peak[1]
            and q.bounds[2] > b
            and p.boundary.intersection(q.boundary).buffer(0.001).covers(seam)
            and q.covers(seam.offset_curve(0.1).interpolate(0.5, normalized=True))
            for q in neighbors
        ):
            continue
        # Every edge must be accounted for by the source outline or a
        # neighboring stroke. A truncated horizontal can otherwise pass.
        exterior = ink.boundary.buffer(0.3)
        unsupported = p.boundary.difference(exterior)
        for q in neighbors:
            if not unsupported.is_empty and q.intersects(p):
                unsupported = unsupported.difference(q.boundary.buffer(0.001))
        if not unsupported.is_empty:
            continue
        tail = LineString(pts[6:])
        if (
            foot[1] - p.bounds[1] > h
            or tail.length > 1.25 * w
            or not exterior.covers(tail)
            or not exterior.covers(LineString([shoulder, peak]))
        ):
            continue
        if any(x1 < x2 or y1 < y2 for (x1, y1), (x2, y2) in pairwise(pts[6:])):
            continue
        line = LineString(median)
        if (
            not p.buffer(0.5).covers(line)
            or median[0][0] > left[0] + h
            or median[-1][1] > foot[1] + h
        ):
            continue
        return {
            "profile": "折部衬线被邻笔覆盖",
            "seam": [peak, joint],
            "depth": round(lo - joint[1], 3),
            "stem_width": round(w, 3),
        }


def seated_shoulder(stem, hook, stem_line, hook_line, ink):
    """Validate a terminal stem against the actual upper bank of the bar.

    Read the serialized seam in either direction. It must sit between the
    medians and continue the exposed edges without a notch at either end.
    """
    from shapely.geometry import Point

    from engine.seam_review import shared_edges

    if (
        len(stem_line) < 2
        or len(hook_line) < 3
        or not stem.touches(hook)
        or any(
            p.geom_type != "Polygon" or p.interiors or not p.is_valid
            for p in (stem, hook)
        )
    ):
        return
    shared = shared_edges(stem, hook)
    if len(shared) != 1:
        return
    seam = shared[0]
    pts = list(seam.simplify(0.01).coords)
    if pts[0][0] > pts[-1][0]:
        pts.reverse()
    if len(pts) not in (2, 3) or pts[0][1] != pts[1][1]:
        return
    left, right = pts[0], pts[-1]
    width = right[0] - left[0]
    if width <= 0 or stem.bounds[1] != left[1]:
        return
    if len(pts) == 3:
        turn = pts[1]
        if not (
            left[0] < turn[0] < right[0]
            and turn[1] < right[1]
            and right[1] - turn[1] < 1.8 * (right[0] - turn[0])
        ):
            return
    # A real seating has original outline on both sides of the terminal
    # stem and the upper edge of the bar is supported beyond the contact.
    a, b = map(LineString, (stem_line, hook_line))
    if (
        not stem.buffer(0.5).covers(a)
        or not hook.buffer(0.5).covers(b)
        or a.intersects(b)
        or Point(stem_line[-1]).distance(seam) > 0.35 * width
        or stem_line[-2][1] <= stem_line[-1][1]
        or b.distance(seam) > 0.5 * width
    ):
        return
    boundary = ink.boundary.buffer(0.15)
    if not boundary.covers(Point(left)) or not boundary.covers(Point(right)):
        return
    # The contact endpoints must be smooth points of the lower stroke,
    # except at the start of a fully exposed shoulder (flat seating).
    ring = list(hook.exterior.coords)[:-1]
    for q in (left, right):
        if q == right and len(pts) == 2:
            continue
        if q not in ring:
            return
        j = ring.index(q)
        chord = LineString([ring[j - 1], ring[(j + 1) % len(ring)]])
        if Point(q).distance(chord) > 0.01:
            return
    # Probe the contact in the normal direction. Each side must be solid,
    # and the lower median must traverse the bar below the contact.
    for f in (0.2, 0.5, 0.8):
        q = seam.interpolate(f, normalized=True)
        if (
            not stem.contains(Point(q.x, q.y + 0.12 * width))
            or not hook.contains(Point(q.x, q.y - 0.12 * width))
            or not b.intersects(LineString([(q.x, q.y), (q.x, q.y - width)]))
        ):
            return
    return {"seam": pts, "width": width}


def native_return(hook, median, ink, others, seat):
    """Validate a complete leftward return independently of atlas phase/length."""
    from shapely.geometry import Point, box

    from engine.seam_review import shared_edges

    if not seat or not LineString(median).is_simple:
        return
    x, y, X, _ = hook.bounds
    top = seat["seam"][0][1]
    depth = top - y
    if depth <= 0 or not ink.buffer(0.1).covers(hook):
        return
    # Three cross-sections of the descending arm must form a single
    # continuous shaft, with an interior median and stable thickness.
    cuts = []
    axis = LineString(median)
    for fraction in (0.35, 0.5, 0.75):
        level = y + fraction * depth
        cut = hook.intersection(LineString([(x - 1, level), (X + 1, level)]))
        if cut.geom_type != "LineString" or cut.is_empty or not cut.intersects(axis):
            return
        cuts.append(cut)
    w = cuts[1].length
    if w <= 0 or any(not 0.75 * w < c.length < 1.25 * w for c in cuts):
        return
    # The whole return, including the end face, must be present on the
    # original outline. A cut through the tip or an attached island fails.
    native = ink.boundary.buffer(0.15)
    end = hook.boundary.intersection(box(x - 1, y - 1, X + 1, y + 0.33 * depth))
    if end.is_empty or not native.covers(end):
        return
    tip = Point(median[-1])
    if (
        abs(tip.x - end.bounds[0]) > 0.18 * w
        or not y < tip.y < y + 0.33 * depth
        or cuts[0].bounds[0] - tip.x < 0.5 * w
        or median[-2][0] <= tip.x
        or tip.distance(end) > 0.2 * w
    ):
        return
    # Outside the return only straight contacts and the independently
    # established seat may account for edges absent from the font.
    other_edges = []
    for other in others:
        if not hook.intersects(other):
            continue
        if not hook.touches(other):
            return
        for edge in shared_edges(hook, other):
            if not edge.equals(LineString(seat["seam"])):
                # A second contact may interrupt the outside of a shaft.
                # It cannot legitimize a missing return or a long recut.
                if (
                    len(edge.simplify(0.01).coords) > 2
                    or edge.distance(end) < 0.1 * w
                    or edge.length > 0.6 * w
                ):
                    return
                other_edges.append(edge)
            native = native.union(edge.buffer(0.15))
    if len(other_edges) > 1 or not native.covers(hook.boundary):
        return
    return {
        "seat": seat,
        "shaft": round(w, 3),
        "return_span": round(cuts[0].bounds[0] - tip.x, 3),
    }


def return_profile(bank, char, features, part):
    """Diagnostic only: do not average two separated populations of hook tips."""
    from engine.contour_model import register, score

    name = "竖折折钩"
    ids = bank.nearest(bank.independent(char, name, features), part)
    if len(ids) < 4 or "有" in features[3:]:
        return

    def tip(record):
        # Registration centres this form and scales both spans to 350.
        p = record[0]
        return float(p[p[:, 1] < -87.5, 0].min())

    try:
        ranked = sorted((tip(bank.records[j]), j) for j in ids)
        gap, n = max((b[0] - a[0], i) for i, (a, b) in enumerate(pairwise(ranked), 1))
        if n < 2 or len(ids) - n < 2:
            return
        left, right = ranked[n - 1][0], ranked[n][0]
        if gap < max(35, 2 * (left - ranked[0][0]), 2 * (ranked[-1][0] - right)):
            return
        record = register(part, features[0], features, name)
        x = tip(record)
        if left + gap / 4 < x < right - gap / 4:
            return
        group = ranked[:n] if x < (left + right) / 2 else ranked[n:]
        selected = tuple(sorted(j for _, j in group))
        result = score(bank.model(selected, features[0]), record, features[0])
    except ValueError:
        return
    return {
        "references": [[bank.labels[j][0], bank.labels[j][3]] for j in selected],
        "local": result["local"],
        "whole": result["whole"],
        "gap": round(gap, 2),
    }


def shoulder_evidence(names, polys, medians, ink):
    seats = {}
    for j, name in enumerate(names):
        if name != "竖折折钩":
            continue
        for i, upper in enumerate(names):
            if upper != "横折":
                continue
            seat = seated_shoulder(polys[i], polys[j], medians[i], medians[j], ink)
            if seat:
                seats[i, j] = seat
    return seats


def ownership_risks(names, polys, seats=None, *, ink=None):
    # Restoration can change a bridge even when neither stroke overlaps.
    hits = inspect(names, polys, transitions=False)[1]
    if ink is not None:
        hits.extend(stem_risks(names, polys, ink))
        hits.extend(crossing_risks(polys, ink))
    for risk in contact_risks(polys):
        if seats and risk["rule"] == "共用切分桥折返":
            i, j = (n - 1 for n in risk["strokes"])
            if (i, j) in seats or (j, i) in seats:
                continue
        hits.append(risk)
    return hits


def audit(glyph, names, ink=None):
    # Ignore subpixel restoration patches, not disjoint stroke regions.
    polys = [shape(parse(s)) for s in glyph["strokes"]]
    return ownership_risks(names, polys, ink=ink)


def apply_verdict(qa, hits):
    qa["ownership_checks"] = hits
    if not hits:
        return
    v = qa["verdict"]
    for field in ("blocking", "reasons"):
        if "stroke_ownership" not in v[field]:
            v[field].append("stroke_ownership")
    v["requires_review"] = True
    v["verdict"] = "needs_review"
    for item in hits:
        for stroke in item["strokes"]:
            if stroke not in v["suspect_strokes"]:
                v["suspect_strokes"].append(stroke)
            v["stroke_checks"].append(
                dict(stroke=stroke, rule=item["rule"], detail="相邻笔画归属不符")
            )
    v["suspect_strokes"].sort()


if __name__ == "__main__":
    bank = OutlineGate(os.environ["OUTLINE_BANK"], os.environ["TARGETS"])
    base = Path(sys.argv[1])
    for char in sys.argv[2]:
        file = base / "detail" / f"{char}-qa.json"
        if not file.exists():
            continue
        qa = json.loads(file.read_text())
        d = json.loads((base / "detail" / f"{char}.json").read_text())
        names = d["names"]
        glyph = json.loads((base / "glyphs" / f"{char}.json").read_text())
        polys = [shape(parse(s)) for s in glyph["strokes"]]
        source = Path("data/font-inputs") / f"{ord(char):x}.json"
        ink = shape(parse(json.loads(source.read_text())["path"]))
        seats = shoulder_evidence(names, polys, glyph["medians"], ink)
        hits = ownership_risks(names, polys, seats, ink=ink)
        rows = []
        # Verify the actual serialized paths with the same pre-median guides.
        # A later contour or corner waiver cannot erase a local defect.
        geometry, errors = segment_checks.check(
            names, [r.get("features") for r in d["outline_gate"]["checks"]],
            polys, d["guides"],
            [p.geom_type == "Polygon" and not p.is_empty and p.is_valid and not p.interiors
             for p in polys],
        )
        for r, poly, line in zip(
            d["outline_gate"]["checks"], polys, d["guides"], strict=True
        ):
            parts = main_parts(poly)
            detached = not parts or (
                len(parts) > 1 and parts[1].area > max(150, 0.04 * poly.area)
            )
            if not r.get("features"):
                rows.append(dict(name=r["name"], stroke=r["stroke"], detached=detached,
                                 suspect=True, distance=None, reason=r.get("reason") or "轮廓分类证据不足"))
                continue
            # Stems and falling strokes need neighbors to locate a hidden projection
            # from a missing one. Keep the full terminal span check on hooks.
            contacts = [p for p in polys if p is not poly and p.is_valid]
            neighbors = None
            if r["name"] == "撇" or (r["features"][0] in ("垂竖","变宽垂竖") and r["features"][3] == "有"):
                neighbors = contacts
            metrics = (
                bank.compare(
                    char, r["name"], r["features"], parts[0], line,
                    neighbors=neighbors, contacts=contacts,
                    ink=ink, check_transition=False,
                )
                if parts
                else dict(reason="空笔")
            )
            if not detached and not hits and r.get("corner_check"):
                bank.confirm_corners(char, r["name"], metrics, parts[0], line, ink, contacts)
            index = r["stroke"] - 1
            # A synthetic rounded cut through a missing hook can look plausible.
            # Require the exposed arc to follow the original font boundary.
            if (not detached and r["name"] == "横折钩"
                    and r["features"][0] == "类似横折" and r["features"][4] == "无"):
                metrics["native_foot"] = native_fold_foot(parts[0], ink)
                if not metrics["native_foot"]:
                    metrics.update(reason="圆弧收尾缺少原字外缘支持", segment_error=True)
            if (r["name"] == "撇" and r["features"][0] == "长撇"
                    and not detached and index not in errors and not metrics.get("segment_error")
                    and not any(r["stroke"] in h["strokes"] for h in hits)):
                proof = inspect_turn(parts[0], ink, contacts, metrics["reason"])
                if proof:
                    metrics.update(reason="", native_turn=proof)
            if (
                r["name"] == "横折"
                and metrics["reason"] == "局部差异"
                and len(parts) == 1
                and index not in errors
                and not metrics.get("segment_error")
                and not any(r["stroke"] in h["strokes"] for h in hits)
            ):
                proof = covered_fold(parts[0], glyph["medians"][index], ink, contacts)
                if proof:
                    metrics.update(original_reason=metrics["reason"], reason="", native_fold=proof)
            if (
                r["name"] == "竖折折钩"
                and metrics["reason"] == "局部差异"
                and len(parts) == 1
                and index not in errors
                and not metrics.get("segment_error")
                and not any(r["stroke"] in h["strokes"] for h in hits)
            ):
                matches = [seat for (i, j), seat in seats.items() if j == index]
                if len(matches) == 1:
                    proof = native_return(
                        parts[0], glyph["medians"][index], ink, contacts, matches[0]
                    )
                    if proof:
                        metrics.update(
                            original_reason=metrics["reason"],
                            reason="",
                            native_return=proof,
                        )
                        profile = return_profile(bank, char, r["features"], parts[0])
                        if profile:
                            metrics["return_profile"] = profile
            if geometry[index]:
                metrics["geometry"] = geometry[index]
            if index in errors:
                metrics["reason"] = errors[index]
            metrics.pop("visible_path", None)
            rows.append(
                dict(
                    name=r["name"],
                    stroke=r["stroke"],
                    detached=detached,
                    suspect=detached or bool(metrics["reason"]),
                    distance=metrics.get("whole"),
                    **metrics,
                )
            )
        apply_shape_verdict(qa, rows)
        apply_verdict(qa, hits)
        apply_ti_checks(qa, d.get("ti_strategies", []), glyph["medians"], polys)
        file.write_text(json.dumps(qa, ensure_ascii=False, separators=(",", ":")))
        if hits:
            print(char, hits)
