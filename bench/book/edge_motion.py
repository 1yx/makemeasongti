"""Anchor an enclosing left sweep to the original font edge.

When an enclosing radical is shallower in two external fonts, actual
leftmost ink along the extended part can demonstrate its whole length.
An interior sweep or an exchange of parallel strokes cannot qualify.
"""
import numpy as np
from shapely.geometry import LineString,Point
from engine.quad_audit import compare_lines
from bench.book.independent import SCALE as PX
from engine.outlines import shape,parse


def left_run(poly,curve,ink):
    left,low,right,high=ink.bounds
    if not (curve.length/(high-low)>.68 and curve.coords[0][1]>high-.19*(high-low)
            and curve.coords[-1][1]<low+.22*(high-low)):
        return
    measured=[]
    for u in np.linspace(.12,.94,17):
        p=curve.interpolate(u,normalized=True)
        ray=LineString([(left-20,p.y),(right+20,p.y)])
        whole=ray.intersection(ink)
        own=ray.intersection(poly)
        if whole.is_empty or own.is_empty or not own.buffer(1).covers(p):
            return
        deviation=abs(whole.bounds[0]-own.bounds[0])*PX
        if deviation>.12 or p.x>left+.34*(right-left):
            return
        measured.append(round(deviation,3))
    return measured


def outside(line,others):
    """Evaluate the outer position independently in each reference."""
    path=LineString(line)
    for d in (.25,.45,.65,.85):
        p=path.interpolate(d,normalized=True)
        rail=LineString([(p.x-1800,p.y),(p.x-5,p.y)])
        if any(rail.intersects(LineString(other))for other in others):
            return False
    return True


def enclosure(sheet,movie,g,code,ink):
    n=len(code)
    if (not sheet.get("atlas") or not movie.get("url") or
            sheet.get("code")!=code or movie.get("code")!=code or
            any(len(v["axes"])!=n for v in (sheet,movie))):
        return
    lines=g["medians"]
    first=compare_lines(lines,sheet["axes"])
    second=compare_lines(lines,movie["axes"])
    if not all(u["stroke"]==i==u["ref"] and u["cos"]>.40 and u["forward"]<u["reverse"]
               for result in (first,second)for i,u in enumerate(result,1)):
        return
    drift=[j for j,u in enumerate(first)if u["forward"]>.22]
    if len(drift)!=1 or code[drift[0]]!="3":
        return
    i=drift[0]
    if any(v[i]["cos"]<.92 or v[i]["margin"]<.04 for v in (first,second)):
        return
    for v in (sheet,movie):
        axes=v["axes"]
        if not outside(axes[i],axes[:i]+axes[i+1:]):
            return
    curve=LineString(lines[i])
    if any(x>=0 for x in np.subtract(lines[i][-1],lines[i][0])):
        return
    evidence=left_run(shape(parse(g["strokes"][i])),curve,ink)
    if not evidence:
        return
    info={k:v for k,v in sheet.items()if k!="axes"}
    info.update(rule="两份参照与原字外缘逐截核查",extended=i+1,external_pairs=second,
                original_edge_px=evidence,recording=movie["sha256"])
    return first,sheet["axes"],info
