"""Edit local contours selected on a proof sheet. No glyph or stroke labels enter these operations.

Links are pairs of endpoint coordinates on the first (main) contour. A
transferred region must share the opposite boundary with its receiving pen.
All original curved edges are preserved. New internal boundaries are straight.
"""
import re
from shapely.geometry import LineString
from shapely.ops import unary_union
from engine.outlines import shape, parse


class Outline:
    def __init__(self, text):
        main,mark,rest=text.partition(" M ")
        commands = re.findall(r"([MLQ])([^MLQZ]*)", main.split("Z")[0])
        if not commands or commands[0][0] != "M" or "C" in main or any(c=="M" for c,_ in commands[1:]):
            raise ValueError("需要单个可追踪的二次曲线主轮廓")
        self.tail = (mark+rest) if mark else ""
        self.edges=[]
        for c, args in commands:
            parts=args.split()
            if len(parts)!=(4 if c=="Q" else 2):
                raise ValueError("未知路径")
            self.edges.append(("L" if c=="M" else c,tuple(parts)))
        if self.point(-1)==self.point(0):
            self.edges[0]=self.edges.pop()

    def point(self,i):
        return tuple(float(v)for v in self.edges[i][1][-2:])

    def index(self,p):
        matches=[i for i in range(len(self.edges)) if self.point(i)==p]
        if len(matches)!=1:
            raise ValueError("端点不唯一 "+str(p))
        return matches[0]

    def start(self,p):
        i=self.index(p)
        self.edges=self.edges[i:]+self.edges[:i]

    def text(self):
        p=self.edges[0][1][-2:]
        return "M "+" ".join(p)+" "+" ".join(c+" "+" ".join(v)for c,v in self.edges[1:]+self.edges[:1])+" Z"+self.tail


def clipped(old, new):
    a,b=[unary_union([shape(parse(p)) for p in paths])for paths in (old,new)]
    if a.symmetric_difference(b).area > .0001:
        raise ValueError("局部改动导致原有墨迹变动")
    return new


def transfer(src,dst,a,t,b):
    """Move an attached tip a→t→b to its adjacent stroke with inverse seam b→t."""
    x,y=Outline(src),Outline(dst)
    x.start(a)
    y.start(b)
    j,h,i=x.index(t),x.index(b),y.index(t)
    if j>=h or i!=h-j:
        raise ValueError("无法一一对应相接边")
    if any(x.point(h-u)!=y.point(u) for u in range(i+1)):
        raise ValueError("相接边走向有误")
    if any(c!="L"for c,_ in x.edges[j+1:h+1]+y.edges[1:i+1]):
        raise ValueError("仅迁移直线接缝")
    if LineString([a,t,b]).length<=LineString([a,b]).length:
        raise ValueError("无多余尖角")
    y.edges[1:i+1]=[("L",x.edges[0][1][-2:])]+x.edges[1:j+1]
    x.edges[1:h+1]=[("L",x.edges[h][1][-2:])]
    return clipped([src,dst],[x.text(),y.text()])


def through(src,near,a,b):
    """Bridge a notch along a straight stem within shared ink."""
    x=Outline(src)
    x.start(a)
    j=x.index(b)
    if j<=1 or any(c!="L"for c,_ in x.edges[1:j+1]):
        raise ValueError("需要直线接缝")
    x.edges[1:j+1]=[("L",x.edges[j][1][-2:])]
    return clipped([src,near],[x.text(),near])[0]
