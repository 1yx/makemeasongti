"""List unusual joins for visual inspection, never a pass / fail verdict.

Each observation comes from a saved outline segment shared by two strokes.
Record the apparent turn at both ends and their distances along the pen.
Do not use decorative correction squares to define seams.
"""
from argparse import ArgumentParser
from collections import defaultdict
import math
import re

from shapely.geometry import LineString, Point

from order_roll import FINAL, ORDER, read, save, slot


def unit(a,b):
    d=math.dist(a,b)
    if d < 1e-6:
        return 0.,0.
    return (b[0]-a[0])/d,(b[1]-a[1])/d


def angle(u,v):
    return round(math.degrees(math.acos(max(-1,min(1,u[0]*v[0]+u[1]*v[1])))),1)


def segments(path):
    for contour in re.findall('M[^M]*',path):
        commands=re.findall('([MLQC])([^MLQCZ]+)',contour)
        if len(commands)<3:
            continue
        points=[]
        for role,coords in commands:
            nums=[float(t) for t in coords.split()]
            points.append((role,tuple(zip(nums[0::2],nums[1::2]))))
        start=points[0][1][-1]
        if math.dist(start,points[-1][1][-1]) > 0.01:
            points.append(('L',(start,)))
        edges=[]
        for op,pts in points[1:]:
            if math.dist(pts[-1],start)>1:
                edges.append((op,start,pts[-1],unit(start,pts[0]),unit(pts[-2] if len(pts)>1 else start,pts[-1])))
            start=pts[-1]
        for n,(op,a,b,u,v) in enumerate(edges):
            if op!='L' or math.dist(a,b)<10:
                continue
            prev=edges[n-1]
            following=edges[(n+1)%len(edges)]
            sa=tuple(round(x,2)for x in a)
            sb=tuple(round(x,2)for x in b)
            yield (sa,sb), (angle(prev[4],u),angle(v,following[3]))


def observed(g):
    edges=defaultdict(list)
    lines=[LineString(ln) for ln in g['medians']]
    for n,s in enumerate(g['strokes']):
        for (a,b),turns in segments(s):
            edges[tuple(sorted((a,b)))].append((n,a,b,turns))
    out=[]
    acute=[]
    for members in edges.values():
        if len(members)<2:
            continue
        for n,a,b,turns in members:
            curve=lines[n]
            pts=[Point(a),Point(b)]
            proj=[curve.project(p) for p in pts]
            rest=[curve.length-t for t in proj]
            inward=min(*proj,*rest)
            span=math.dist(a,b)
            axial=abs(proj[0]-proj[1])/span
            distances=[round(curve.distance(p),1)for p in pts]
            # Interior, short-circuit across a stroke edge or an abrupt extra turn.
            # A join at an ordinary pen terminal is excluded from this list.
            if inward>30 and (max(turns)>48 or abs(distances[0]-distances[1])>18):
                out.append(dict(n=n+1,adjacent=[j+1 for j,*_ in members if j!=n],
                            shared=[a,b],turn=turns,inward=round(inward,1),
                            distance=distances,span=round(span,2),axial=round(axial,2)))
            tip=turns.index(max(turns))
            if turns[tip]>138 and span>19 and distances[tip]>23:
                for j,*_ in members:
                    if n==j:
                        continue
                    distance=lines[j].distance(pts[tip])
                    if distances[tip]>distance*1.1:
                        acute.append(dict(n=n+1,adjacent=[j+1],shared=[a,b],turn=turns,
                                     distance=distances,adjacent_distance=round(distance,1),span=round(span,2)))
    return out,acute


def main():
    ap=ArgumentParser(description=__doc__)
    ap.add_argument('batches',type=int,nargs='+')
    args=ap.parse_args()
    queue=read(ORDER)
    for n in args.batches:
        joins={}
        tips={}
        for k in queue[n-1]:
            source=FINAL/f'glyphs/{k}.json'
            item,spikes=observed(read(source))
            if item:
                joins[k]=item
            if spikes:
                tips[k]=spikes
        save(slot(n)/'joins.json',joins)
        save(slot(n)/'tips.json',tips)
        print(n,len(joins),sum(map(len,joins.values())),len(tips),flush=True)


if __name__=='__main__':
    main()
