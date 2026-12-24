"""Independent checks for turns on the serialized long 撇 contour."""

import numpy as np
from shapely.errors import GEOSException
from shapely.geometry import LineString, Point
from shapely.ops import substring

from engine.pie_rules import edges, arc, at, length


def turns(edge, reach):
    """Signed turn at each vertex, using short chords on either side."""
    s = arc(edge)
    a = edge - at(edge, s, s - reach)
    b = at(edge, s, s + reach) - edge
    angles = np.degrees(np.arctan2(a[:, 0]*b[:, 1] - a[:, 1]*b[:, 0], (a*b).sum(1)))
    angles[[0, -1]] = 0
    return angles


def terminal_contact(line, border, neighbors, sign):
    # Do not jump over an exposed stretch to a crossing in the middle.
    # Allow the original outline and the join to coincide at the corner.
    last = count = 0
    for d in np.arange(1., line.length * .4, 2.):
        q = line.interpolate(sign*d)
        if border.distance(q) <= .8:
            if not count and d <= 6:
                continue
            break
        if not any(edge.distance(q) <= .8 for edge in neighbors):
            break
        last = d
        count += 1
    if count < 2:
        return 0.
    # Snap the sampled transition to the actual seam vertex.
    s = arc(np.asarray(line.coords)[::sign])
    near = s[np.abs(s-last) <= 3]
    return float(near[-1]) if len(near) else last+2


def cap_root(right, border):
    # The sloping face may be split into multiple segments. Only trace
    # the curved return if its underside actually exists in the original.
    s = arc(right)
    top = np.flatnonzero(s < min(125, s[-1]*.55))
    tip = top[np.argmax(right[top, 0])]
    angles = turns(right, 9)
    for j in range(tip+1, len(right)-1):
        if s[j]-s[tip] > 75 or s[-1] - s[j] < 32:
            break
        if angles[j] < 22 or right[tip, 0]-right[j, 0] < 12:
            continue
        part = right[tip:j+1]
        if len(part) < 3 or np.any(np.diff(part[:, 0]) > .5):
            continue
        if np.max(abs(turns(part, 6))) >= 60:
            continue
        chord = LineString([part[0], part[-1]])
        if max(chord.distance(Point(q)) for q in part) < .6:
            continue
        if all(border.distance(Point(q)) < .8 for q in part):
            return j
    return 0


def shaft_widths(left, right):
    # Probe the exposed rails directly, independently of the guide or donor.
    s = arc(left)
    stations = np.linspace(.08, .92, 17)*s[-1]
    centers = at(left, s, stations)
    direction = at(left, s, stations+6) - at(left, s, stations-6)
    normal = direction[:, ::-1]*[-1, 1]/length(direction)[:, None]
    rail = LineString(right)
    widths = []
    for q, n in zip(centers, normal):
        hit = rail.intersection(LineString([q, q+140*n]))
        if hit.is_empty:
            if widths:
                break
            continue
        if hit.geom_type != "Point":
            return None
        widths.append(hit.distance(Point(q)))
    if len(widths) < 11:
        return None
    return np.array(widths)


def inspect_turn(poly, ink, neighbors, reason):
    """Return evidence only for an end join or a native serif, never a body kink."""
    if reason not in ("左缘转角异常", "右缘转角异常") or ink is None:
        return None
    try:
        left, right, _ = edges(poly, neighbors)
        border = ink.boundary
        other = [q.boundary for q in neighbors if not q.is_empty]
        head_face = LineString([left[0], right[0]])
        seated = (head_face.length >= 12 and border.distance(head_face.interpolate(.5, normalized=True)) > .8
                  and any(edge.buffer(.8).covers(head_face) for edge in other))
        # The end face may be split where it first touches the next stroke.
        # Only reunite a short native continuation of a proven shared face.
        tail_face = LineString([left[-1], right[-1]])
        split_tail = (len(left) > 2 and length(left[-1]-left[-2]) <= 12
                and np.dot(left[-1]-left[-2], right[-1]-left[-1]) > 0
                and border.buffer(.8).covers(LineString(left[-2:]))
                and any(edge.buffer(.8).covers(tail_face) for edge in other))
        if split_tail:
            left = left[:-1]
        root = cap_root(right, border)
        # A shared end can leave very little right rail below the serif.
        # Verify both entire rails before measuring from that shorter side.
        reverse_probe = (
            reason == "右缘转角异常" and root > 0
            and arc(right[root:])[-1] < arc(left)[-1]
            and any(edge.buffer(.8).covers(tail_face) for edge in other)
            and border.distance(tail_face.interpolate(.5, normalized=True)) > .8
            and all(border.buffer(.8).covers(LineString(rail)) for rail in (left, right[root:]))
        )
        rails, contacts = [], []
        for points in (left, right[root:]):
            if np.max(abs(turns(points, 6))) >= 90:
                return None
            line = LineString(points)
            head, tail = [terminal_contact(line, border, other, sign) for sign in (1,-1)]
            rail = np.asarray(substring(line, head, line.length-tail).coords)
            minimum = 32 if reverse_probe and len(rails) == 1 else 40
            if len(rail) < 2 or arc(rail)[-1] < minimum:
                return None
            rails.append(rail)
            contacts.append([head, tail])
        side = int(reason.startswith("右"))
        if not any(contacts[side]) and not (side and root) and not seated and not split_tail:
            return None
        peaks = [float(np.max(abs(turns(p, 10)))) for p in rails]
        if max(peaks) > 18:
            return None
        widths = shaft_widths(*rails)
        from_right = widths is None and reverse_probe
        if from_right:
            # Reverse both directions to retain inward normals, then restore
            # head-to-tail order for the same taper and notch checks.
            widths = shaft_widths(rails[1][::-1], rails[0][::-1])
            if widths is not None:
                widths = widths[::-1]
        if widths is None or not 20 < max(widths) < 110:
            return None
        step = np.diff(widths)
        if step.max() > 6 or np.any((step[:-1] < -8) & (step[1:] > 4)):
            return None
        return dict(initial=reason, from_right=bool(from_right), seated=seated, split_tail=bool(split_tail), contacts=contacts, native_serif=bool(root),
                    turns=np.round(peaks, 2).tolist(), widths=widths.round(2).tolist())
    except (ValueError, GEOSException):
        return None
