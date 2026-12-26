"""Proposal-only repairs derived from two neighboring stroke outlines.

Do not use this for acceptance. No character, QA, history or task-specific
numbers enter any of the detectors. All comparisons are font-space distances
or dimensions measured relative to the original shapes.
"""
from __future__ import annotations
from dataclasses import dataclass
from shapely import get_parts
from shapely.geometry import Point, Polygon, LineString, box
from draft_junctions import PX, shape, parse
from draft_ownership_geometry import single, outline
from shapely.ops import unary_union


@dataclass(frozen=True)
class Patch:
    rule: str
    ids: tuple[int, ...]
    pieces: tuple
    lines: tuple
    measures: dict


def pieces_at_y(p, y):
    a, _, b, _ = p.bounds
    across = LineString([(a-1, y), (b+1, y)])
    return [s for s in get_parts(p.intersection(across)) if s.geom_type == 'LineString']


def down_center(p):
    _, low, _, high = p.bounds
    span = high-low
    body = []
    for step in range(1, 16):
        y = high - step*span/16
        cuts = pieces_at_y(p, y)
        if len(cuts) != 1:
            return
        x0, _, x1, _ = cuts[0].bounds
        body.append([(x1+x0)/2, y])
    if LineString(body).difference(p).length < .001:
        return body


def dot_tail(i, j, paths, medians):
    """Two points touch end-to-end. The top point spans the full second height.

    The shared diagonal must end at the lower point's top, and the latter's
    top must be an actual concave waist of the upper point. Split across this
    waist, restore the lower point's full body and redistribute both medians.
    """
    a, b = paths[i], paths[j]
    l, bot, r, top = a.bounds
    bl, bb, br, y = b.bounds
    if not (y < top - 1.65*PX and .23 < (y-bot)/(top-bot) < .62):
        return
    if abs(bb-bot) > .24*PX or br <= r or a.distance(b) > .02:
        return
    if b.area > .55*a.area or a.intersection(b).area > .001:
        return
    if not 1.4*PX < y-bb < 7.5*PX or not .6*PX < br-bl < 7.5*PX:
        return
    contact = a.boundary.intersection(b.buffer(.05, quad_segs=2))
    if contact.length < .75*(y-bb) or abs(contact.bounds[3]-y) > .05*PX:
        return
    # The outer right edge is convex above the contact and turns inward at
    # the junction. Exclude partially stacked dots without this indentation.
    span = min(top-y, y-bb)
    xs = []
    for h in (y+.22*span, y+.02, y-.22*span):
        cuts = pieces_at_y(a, h)
        if len(cuts) != 1:
            return
        xs.append(cuts[0].bounds[2])
    if min(xs[0],xs[2])-xs[1] < .045*PX:
        return
    chip = single(a.intersection(box(l-1, bot-1, r+1, y)))
    if chip is None or not .20*a.area < chip.area < .70*a.area:
        return
    z, w = single(a.difference(chip)), single(b.union(chip))
    if z is None or w is None or not .53 < w.area/z.area < 1.85:
        return
    la, lb = down_center(z), down_center(w)
    if not la or not lb or min(la[-1][0]-la[0][0], lb[-1][0]-lb[0][0]) < .4*PX:
        return
    return Patch("相接双点", (i,j), (z,w), (la,lb),
                 dict(shared_edge=contact.length, transferred_area=chip.area, depth=y-bot))


def vertical_notch(i, j, paths, medians, labels=()):
    """Close a short V-cut where a transverse bar crosses a straight stem.

    Require a sharp concavity, both endpoints on the same flank in the
    interior of a stem, vertical support above and below, and an existing
    neighboring horizontal covering the material. Keep the bar intact.
    """
    a, b = paths[i], paths[j]
    l, bot, r, top = a.bounds
    if top-bot < 3.3*(r-l) or b.distance(a) > .02:
        return
    line = LineString(medians[i])
    if line.bounds[2]-line.bounds[0] > 1.5*PX:
        return
    pts = list(a.exterior.simplify(.18).coords)[:-1]
    n = len(pts)
    for k, p in enumerate(pts):
        lo, hi = pts[(k-1)%n], pts[(k+1)%n]
        if lo[1] > hi[1]:
            lo, hi = hi, lo
        h = hi[1]-lo[1]
        if not 1.0*PX < h < 4.2*PX or not lo[1]+.12*h < p[1] < hi[1]-.12*h:
            continue
        if min(lo[1]-bot,top-hi[1]) < 3.5*PX or abs(lo[0]-hi[0]) > .85*h:
            continue
        side = 1 if (lo[0]+hi[0])/2 < line.centroid.x else -1
        depth = side*(p[0]-.5*(lo[0]+hi[0]))
        if depth < .84*PX or depth/h < .41:
            continue
        chip = Polygon([lo,p,hi])
        if chip.area < .78*PX**2 or a.intersection(chip).area > .002:
            continue
        if chip.difference(b).area > .002:
            continue
        # Demand vertical ink on this flank both above and below the gap.
        samples = [pieces_at_y(a,t) for t in (hi[1]+2*PX,lo[1]-2*PX)]
        if any(len(s) != 1 for s in samples):
            continue
        edges = [s[0].bounds[0 if side==1 else 2] for s in samples]
        if abs(edges[0]-hi[0]) > .75*PX or abs(edges[1]-lo[0]) > .75*PX:
            continue
        if b.bounds[0] > min(edges)-1.1*PX or b.bounds[2] < max(edges)+1.1*PX:
            continue
        z = single(a.union(chip))
        if z is None:
            continue
        if abs(lo[0]-hi[0]) <= .42*PX:
            return Patch("交横处竖缘内缺", (i,j), (z,b), (medians[i],medians[j]),
                         dict(depth=depth, restored_area=chip.area, vertical_span=h))

        # An offset lower flank may be an adjacent falling stroke's shoulder.
        # Rejoin the two aligned ends of the shaft, returning that sliver only
        # when the stroke below shares the complete intervening edge.
        if side != 1 or hi[0] <= lo[0]:
            continue
        tail = pts[(k-2)%n] if lo == pts[(k-1)%n] else pts[(k+2)%n]
        if not 1.2*PX < lo[1]-tail[1] < 10*h:
            continue
        if abs(tail[0]-hi[0]) > min(.56*PX, .055*(hi[1]-tail[1])):
            continue
        wedge = Polygon([hi,lo,tail])
        overlap = single(a.intersection(wedge))
        stem = single(z.difference(wedge))
        if overlap is None or stem is None:
            continue
        for t,label in enumerate(labels):
            if label not in ("撇","平撇") or t in (i,j):
                continue
            c = paths[t]
            if abs(c.bounds[3]-lo[1]) > .09 or c.distance(overlap) > .02:
                continue
            exposed = LineString((lo,tail)).difference(c.buffer(.15,quad_segs=2))
            if exposed.length > .15:
                continue
            branch = single(c.union(overlap))
            if branch is None or overlap.area > .25*branch.area:
                continue
            # Center the entrance on the restored shoulder. Preserve the
            # taper and the remainder of the original falling trajectory.
            lm = []
            for x,y in medians[t]:
                if tail[1] < y <= lo[1]:
                    scan = pieces_at_y(branch,y)
                    if len(scan)==1:
                        x0,_,x1,_ = scan[0].bounds
                        x = (x0+x1)/2
                lm.append([x,y])
            if LineString(lm).difference(branch).length > .01:
                continue
            return Patch("横竖撇三笔交口", (i,j,t), (stem,b,branch),
                         (medians[i],medians[j],lm),
                         dict(depth=depth, restored_area=chip.area, vertical_span=h,
                              shoulder_transfer=overlap.area))


def hanging_triangle(i,j,paths,medians):
    """A falling stroke starts at an oblique cut beneath a straight bar.

    The chip must be a small right triangle at the outer edge of the bar,
    pointed into a falling stroke with the same upper width and a matching
    diagonal. A true roof serif is on the upper side and is left intact.
    """
    a, b = paths[i], paths[j]
    l, bot, r, top = a.bounds
    if r-l < 4.1*(top-bot) or a.distance(b) > .02:
        return
    if b.bounds[3]-b.bounds[1] < 4.5*PX or b.bounds[2] > r+.2*PX:
        return
    pts = list(a.exterior.simplify(.04).coords)
    for p, q in zip(pts, pts[1:]):
        y = p[1]
        if abs(p[1]-q[1]) > .04 or abs(p[0]-q[0]) < .52*(r-l):
            continue
        if not .65*PX < y-bot < 2.5*PX or abs(y-b.bounds[3]) > .07:
            continue
        chip = single(a.intersection(box(l-1,bot-1,r+1,y)))
        if chip is None:
            continue
        left, _, right, _ = chip.bounds
        if abs(r-right) > .08 or not 1.1*PX < right-left < min(6*PX, .31*(r-l)):
            continue
        if not .44 < chip.area/((y-bot)*(right-left)) < .56:
            continue
        if abs(b.bounds[2]-r) > .13 or chip.distance(b) > .01:
            continue
        diagonal = LineString([(left,y),(right,bot)])
        if diagonal.difference(b.buffer(.05,quad_segs=2)).length > .06:
            continue
        if Point(medians[j][0]).distance(chip) > 2.0*PX:
            continue
        z, w = single(a.difference(chip)), single(b.union(chip))
        if z is None or w is None:
            continue
        mx = (left+right)/2
        lm = [[mx, y-1]]+[v for v in medians[j] if v[1] < bot-1]
        if len(lm) < 2 or LineString(lm).difference(w).length > .01:
            continue
        return Patch("横尾误入撇肩", (i,j), (z,w), (medians[i], lm),
                     dict(depth=y-bot,transferred_area=chip.area,shared_diagonal=diagonal.length))


def generate(g, labels):
    paths = [shape(parse(s)) for s in g["strokes"]]
    medians = g["medians"]
    for i, (a, label) in enumerate(zip(paths,labels,strict=True)):
        if a.geom_type != "Polygon":
            continue
        for j, b in enumerate(paths):
            if i == j or b.geom_type != "Polygon":
                continue
            rule = None
            if label in ("竖","竖钩") and labels[j] == "横":
                rule = vertical_notch
            elif label in ("点","平点") and labels[j] in ("点","平点"):
                rule = dot_tail
            elif label == "横" and labels[j] in ("撇","平撇"):
                rule = hanging_triangle
            if not rule:
                continue
            patch = (rule(i,j,paths,medians,labels) if rule == vertical_notch
                     else rule(i,j,paths,medians))
            if patch is None:
                continue
            before = unary_union([paths[n] for n in patch.ids])
            after = unary_union(patch.pieces)
            if before.symmetric_difference(after).area > .01:
                continue
            ss, mm = list(g["strokes"]), list(g["medians"])
            for idx, part, axis in zip(patch.ids, patch.pieces, patch.lines):
                if paths[idx].symmetric_difference(part).area > .001:
                    ss[idx] = outline(part)
                mm[idx] = axis
            if any(not LineString(mm[k]).is_simple or
                    LineString(mm[k]).difference(shape(parse(ss[k]))).length > .01
                    for k in patch.ids):
                continue
            yield patch,dict(g,strokes=ss,medians=mm)
