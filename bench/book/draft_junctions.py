"""Locate possible ownership errors at a straight stroke and a left-falling stroke.

Run from the workspace with .venv/bin/python bench/book/draft_junctions.py.
Inputs are only deposited strokes, medians and catalog stroke labels. No
verdicts or editing histories are used. Findings are proposed editing sites,
never a gate. Coordinates and lengths are in the 1024-unit font plane.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from hashlib import sha256
from itertools import combinations
import argparse
import json
import math
from pathlib import Path
import sys

import numpy as np
from shapely import get_parts
from shapely.geometry import LineString, Point

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from engine.outlines import parse, shape

BOOK = ROOT / "build/book_11062"
PX = 1024 / 100
STRAIGHT = {"竖": True, "竖钩": True, "横": False}
FALLING = {"撇", "平撇", "竖撇"}


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
    tmp.replace(path)


def digest(raw):
    return sha256(raw).hexdigest()


def rxy(p):
    return [round(float(x), 2) for x in p]


@dataclass(frozen=True)
class Band:
    """Pair of facing axial edges, with a common interval lo..hi."""
    low: float
    high: float
    lo: float
    hi: float

    @property
    def width(self):
        return self.high - self.low


def bands(poly, vertical):
    # A brush cap, turning corner or single straight edge is not a shaft.
    pairs = []
    for body in get_parts(poly):
        if body.geom_type != "Polygon":
            continue
        pts = list(body.exterior.simplify(1.25).coords)
        edges = []
        for a, b in zip(pts, pts[1:]):
            t0, t1 = a[int(vertical)], b[int(vertical)]
            d0, d1 = a[int(not vertical)], b[int(not vertical)]
            span = abs(t1 - t0)
            if span >= 2.7 * PX and abs(d1-d0) <= max(2, .034 * span):
                edges.append(((d0 + d1) / 2, min(t0, t1), max(t0, t1), t1 > t0))
        for a, b in combinations(edges, 2):
            width = abs(a[0]-b[0])
            lo, hi = max(a[1], b[1]), min(a[2], b[2])
            if a[3] != b[3] and 12 < width < 145 and hi-lo >= max(2.65*PX, .59*width):
                pairs.append(Band(min(a[0], b[0]), max(a[0], b[0]), lo, hi))
    return sorted(pairs, key=lambda b: b.hi - b.lo, reverse=True)


def head(stem, fall, vertical):
    """The same two sides recur *inside another stroke* beyond the stem end."""
    bounds = stem.bounds
    donor = fall.bounds
    if vertical:
        if donor[3] - bounds[3] < 3 * PX:
            return
    elif max(donor[2]-bounds[2], bounds[0]-donor[0]) < 3*PX:
        return
    own = bands(stem, vertical)
    if not own:
        return
    a = own[0]
    width = a.width
    if a.hi-a.lo < .8*width:
        return
    side = int(not vertical)
    axis = int(vertical)
    # A separate continuation across a deliberate white gap is not ownership.
    if fall.distance(stem) > 2:
        return
    if max(a.low-donor[side], donor[side+2]-a.high) < max(.63*width, 2*PX):
        return
    for b in bands(fall, vertical):
        error = max(abs(a.low-b.low), abs(a.high-b.high))
        if error > max(3, .12 * width):
            continue
        for sign in ((1,) if vertical else (-1, 1)):
            own_edge = bounds[axis+2] if sign > 0 else -bounds[axis]
            start, end = (b.lo, b.hi) if sign > 0 else (-b.hi, -b.lo)
            missing = end-max(start, own_edge)
            if missing < max(3 * PX, .76 * width):
                continue
            # A slanted boundary and one crossing bar can interrupt both
            # visible flanks for a few shaft widths at the fork.
            if start-own_edge > max(width*2.65, 5 * PX):
                continue
            # The matching run must connect to the original segment, and the
            # donor must bend away across the junction towards the other side.
            other = donor[axis] if sign > 0 else -donor[axis+2]
            if own_edge-other < .40*width:
                continue
            x0,x1 = a.low,a.high
            y0,y1 = sorted((sign*own_edge,sign*end))
            box = (x0,y0,x1,y1) if vertical else (y0,x0,y1,x1)
            yield dict(kind="竖头落入撇" if vertical else "横端落入撇", bounds=rxy(box),
                       width=round(width,2), extension=round(missing,2),
                       flank_deviation=round(error,2), side="上" if vertical else ("右" if sign>0 else "左"))
            return


def reflexes(part):
    """Find corners where a side turns back inwards beside a projection."""
    for poly in get_parts(part):
        if poly.geom_type != "Polygon":
            continue
        ring = poly.exterior.simplify(.09 * PX)
        xy = list(ring.coords)[:-1]
        if len(xy) < 3:
            continue
        area = sum(a[0]*b[1] - a[1]*b[0] for a,b in zip(xy,xy[1:]+xy[:1]))
        orient = 1 if area>0 else -1
        for i,mid in enumerate(xy):
            p,q = xy[i-1],xy[(i+1)%len(xy)]
            ax,ay,bx,by = mid[0]-p[0],mid[1]-p[1],q[0]-mid[0],q[1]-mid[1]
            turn = math.atan2(orient*(ay*bx-ax*by),ax*bx+ay*by)
            if turn > math.radians(24):
                yield Point(mid), math.degrees(turn)


def splinters(part, line):
    """Narrow branches surviving as isolated lobes after a local opening.

    Erosion is solely a measurement tool. No output path is made from it.
    """
    # 100 px display: a stalk narrower than ~1.6 pixels can appear as an
    # attached spike if several pixels long. Ignore tiny tip antialiasing.
    inner = part.buffer(-.83 * PX, quad_segs=3)
    if inner.is_empty:
        return
    solid = inner.buffer(.89 * PX, quad_segs=3)
    insets = None
    for chip in get_parts(part.difference(solid)):
        if chip.geom_type != "Polygon" or chip.area < .36*PX*PX:
            continue
        x0, y0, x1, y1 = chip.bounds
        if math.hypot(x1-x0, y1-y0) < 2.25*PX:
            continue
        xy = np.asarray(chip.exterior.simplify(.55).coords)
        if len(xy)<3:
            continue
        # Work in the chip's coordinates; a diagonal branch has a large
        # axis-aligned box even if it is extremely thin.
        delta = xy-xy.mean(axis=0)
        i = np.argmax((delta*delta).sum(axis=1))
        base = xy[i]
        d = xy-base
        vector = d[np.argmax((d*d).sum(axis=1))]
        length = float(np.linalg.norm(vector))
        if length < 2.25*PX:
            continue
        width = chip.area/length
        vector /= length
        breadth = float(np.ptp(d @ np.array((-vector[1],vector[0]))))
        if width > min(1.19*PX, .303*length) or breadth > .63*length:
            continue
        # A genuine terminal is often traced by its own median. An unsupported
        # whisker typically projects well beyond that trace.
        ends = (Point(base), Point(base+vector*length))
        tip = max(ends, key=lambda p: solid.distance(p))
        reach = solid.distance(tip)
        if reach < 1.6*PX or tip.distance(line) < 1.50*PX:
            continue
        t = line.project(tip)
        end_gap = min(t,line.length-t)
        if end_gap < min(1.3*PX,.11*line.length) and tip.distance(line) < 3.6*PX:
            continue
        if min(tip.distance(Point(line.coords[j])) for j in (0,-1)) < 2.1*PX:
            continue
        if insets is None:
            insets = list(reflexes(part))
        # A clean oblique cut and an extra twig can have identical taper.
        # A bend back into the parent contour at the root separates them.
        turn = max((val for p,val in insets
                    if chip.distance(p)<.69*PX and tip.distance(p)>.53*reach), default=0)
        if width<.25*PX:
            geometry="亚像素细丝"
        elif turn>=38:
            geometry="交界处反折"
        else:
            geometry="斜切端部"
        kind = "细长碎边" if (breadth < .34 * length or width < .53*PX) else "交界尖角"
        yield chip, dict(kind=kind,bounds=rxy(chip.bounds),tip=rxy(tip.coords[0]),
                         length=round(length,2),mean_width=round(width,2),
                         geometry=geometry,inner_turn=round(turn,1),
                         reach=round(reach,2),off_median=round(tip.distance(line),2))


def locate(strokes, medians, names):
    """Index-free geometry, with 1-based stroke indices attached only at output."""
    if len(strokes) != len(medians) or len(names) != len(strokes):
        raise ValueError("笔数与笔名不符")
    straight = [i for i,n in enumerate(names) if n in STRAIGHT]
    falling = [i for i,n in enumerate(names) if n in FALLING]
    if not straight or not falling:
        return []
    polygons = {}
    def geom(i):
        if i not in polygons:
            polygons[i] = shape(parse(strokes[i]))
        return polygons[i]
    chips = {}
    buffer = {}
    found = []
    for i in straight:
        a = geom(i)
        for j in falling:
            b = geom(j)
            if a.is_empty or b.is_empty or a.distance(b)>2.0:
                continue
            for ev in head(a,b,STRAIGHT[names[i]]):
                found.append(dict(ev, strokes=[i+1,j+1], source=j+1, target=i+1))
            for src,dst in ((i,j),(j,i)):
                if src not in chips:
                    chips[src] = list(splinters(geom(src),LineString(medians[src])))
                for chip,ev in chips[src]:
                    near = geom(dst)
                    if chip.distance(near)>2:
                        continue
                    if dst not in buffer:
                        buffer[dst]=near.buffer(2.3,quad_segs=2)
                    contact = chip.intersection(buffer[dst])
                    if contact.is_empty:
                        continue
                    x0,y0,x1,y1 = contact.bounds
                    contact_length = math.hypot(x1-x0,y1-y0)
                    if contact_length < .49*ev["length"]:
                        continue
                    found.append(dict(ev,strokes=[src+1,dst+1],source=src+1,
                                      target=dst+1,contact=round(contact_length,2)))
    return found


def run(book=BOOK, *, progress=False):
    manifest_path = book/"manifest.json"
    catalog_path = book/"data/catalog.json"
    table = manifest_path.read_bytes()
    catalog = catalog_path.read_bytes()
    rows = json.loads(table)
    sequence = json.loads(catalog)["characters"]
    out = book/"junctions"
    version = digest(Path(__file__).read_bytes() + b"\n" + catalog)
    previous = out/"versions.json"
    cache = json.loads(previous.read_bytes()) if previous.exists() else {}
    if cache.get("version") != version:
        cache = {}
    hashes = {}
    candidates = {}
    skipped = {}
    tally = Counter()
    profiles = Counter()
    keys = list(rows)
    def show(index, status="working"):
        if progress:
            write(book/"agents/drafts.json", dict(stage="检查横竖与撇的接缝", task="交点归属复查",
                upstream="落盘稿件", prior_extra=174, phase="verify",released=len(rows),total=len(rows),
                done=len(hashes),changed=0,status=status,keys="".join(keys[index:index+8]),
                candidates=len(candidates),skipped=len(skipped)))
    def commit():
        write(previous, dict(version=version,manifest_sha256=digest(table),
                             glyphs=hashes,candidates=candidates))
        write(out/"candidates.json",candidates)
        write(out/"summary.json",dict(
            manifest_sha256=digest(table), code_sha256=digest(Path(__file__).read_bytes()),
            catalog_sha256=digest(catalog),total=len(rows),scanned=len(hashes),flagged=len(candidates),
            events=dict(tally), profiles=dict(profiles), skipped=skipped))
    for pos,key in enumerate(keys):
        if pos % 8 == 0:
            show(pos)
        if pos and pos % 512 == 0:
            commit()
        file = Path(rows[key]).resolve()
        if not file.is_relative_to(ROOT):
            skipped[key] = "outside-workspace"
            continue
        try:
            raw = file.read_bytes()
            sha = digest(raw)
            if cache.get("glyphs",{}).get(key)==sha:
                found = cache["candidates"].get(key,{}).get("events",[])
            else:
                glyph = json.loads(raw)
                if glyph["char"] != key:
                    skipped[key]="glyph-identity"
                    continue
                labels = [r[0] for r in sequence[key]["sequence"]]
                found = locate(glyph["strokes"],glyph["medians"],labels)
        except (FileNotFoundError, ValueError, IndexError, KeyError) as e:
            skipped[key] = type(e).__name__
            continue
        hashes[key] = sha
        if found:
            candidates[key] = dict(glyph_sha256=sha, events=found,
                                   strokes=sorted({v for ev in found for v in ev["strokes"]}))
            tally.update(ev["kind"] for ev in found)
            profiles.update(ev.get("geometry", "直边续接") for ev in found)
    commit()
    show(max(0,len(keys)-8), "waiting" if skipped else "done")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--progress",action="store_true",help="更新本组进度")
    opts=parser.parse_args()
    run(progress=opts.progress)
