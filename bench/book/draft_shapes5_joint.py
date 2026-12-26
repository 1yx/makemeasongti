"""Finish transfers whose touching boundary has nearly coincident vertices.

Preserve all original material. When the logical recipient has two apparent
islands, also test a short connection inside the donor's ink. A cavity can
only be filled when all its material is already present in the pair.
"""
from shapely.geometry import Polygon
from draft_ownership_geometry import PX,single
from draft_shapes2_detail import polygons
from draft_shapes4_exchange import produce
from draft_shapes5_geometry import small_branch


def joined(a,b,piece):
    ink=a.union(b)
    raw=b.union(piece)
    changes=[raw]
    if raw.geom_type=="MultiPolygon":
        near=b.intersection(piece.buffer(.22*PX,join_style=2))
        if near.is_empty:return
        wedge=piece.union(near).convex_hull
        if wedge.area-piece.area>.44*piece.area:return
        changes.append(raw.union(wedge.intersection(ink)))
    for p in changes:
        if p.geom_type!="Polygon":continue
        filled=Polygon(p.exterior.coords)
        if filled.difference(ink).area>.006:continue
        if filled.difference(raw).area>.42*piece.area:continue
        yield filled


def events(names,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon" or names[i] not in ("竖","横"):continue
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or names[j] not in ("撇","平撇","捺","点"):continue
            if a.distance(b)>.03:continue
            for piece,aa,bb in small_branch(a,b,axes[i],names[i]=="竖"):
                if single(bb) is not None:continue
                for attached in joined(a,b,piece):
                    yield i,j,"沿原有交界续回斜笔",piece,{i:aa,j:attached}
                    yield i,j,"分清斜笔首与直笔侧缘",piece,{i:aa,j:attached.difference(aa)}


def generate(g,names):
    yield from produce(g,names,events)


if __name__=="__main__":
    from draft_shapes5 import OUT,read
    from draft_shapes4_scan import scan,sheet
    queue=read(OUT/"queue.json")
    scan("joint",generate,queue,root=OUT)
    sheet("joint","joints","joint",queue,root=OUT)
    panels=read(OUT/"plates/joints.json")
    for page in sorted({s["sheet"]for row in panels.values()for s in row}):
        print(page,"".join(k for k,v in panels.items() if any(z["sheet"]==page for z in v)))
