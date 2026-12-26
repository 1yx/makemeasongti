from bench.book.independent import read,save
from bench.book.artifacts import file_key
from engine.outlines import parse, shape
from shapely.geometry import LineString,Point
from pathlib import Path
from itertools import combinations
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
PX=100/1024

def check(polys,lines):
    zones=[]
    for i,j in combinations(range(len(polys)),2):
        p,q=polys[i],polys[j]
        if not p.intersects(q):
            continue
        # A filled region projected onto the very end of a path is a
        # contact, not necessarily an intentional full-width crossing.
        joint=p.intersection(q)
        if joint.area*PX**2<.5:
            continue
        x,y=lines[i],lines[j]
        center=joint.centroid
        start=[c.project(center) for c in [x,y]]
        ds=[min(d,c.length-d)*PX for c,d in zip((x,y),start)]
        # Only a single spatial cluster may contribute to a point.
        if min(ds)<1.25 and (joint.geom_type=='Polygon' or
                    sum(t.area*PX**2>.04 for t in getattr(joint,'geoms',[]))==1):
            zones.append([i+1,j+1,round(joint.area*PX**2,2),*[round(v,2) for v in ds]])
    return zones

def warnings(polys,medians):
    lines=[LineString(m) for m in medians]
    for i,j,area,u,v in check(polys,lines):
        # Require a pixel of shared ink or a pen tip that ventures into
        # the other filled shape. Mere edge contacts are not counted.
        depth=0.
        for a,b in ((i,j),(j,i)):
            for pos in [0,-1]:
                p=Point(medians[a-1][pos])
                region=polys[b-1]
                if region.contains(p):
                    depth=max(depth,p.distance(region.boundary)*PX)
        if area>=1 or depth>=.25:
            yield dict(kind="端部重复用墨",strokes=[i,j],area=area,
                       tip_inset=round(depth,3),distances=[u,v])


def check_one(pair):
    k,path=pair
    g=read(path)
    ps=[shape(parse(s))for s in g["strokes"]]
    traces=[LineString(s) for s in g["medians"]]
    return k,check(ps,traces)

def main():
    stats={}
    m=read('manifest.json')
    rows="".join(m)
    state=Path("progress/end.json")
    def update(i):
        save(state,dict(name="收笔重叠检查",done=i,total=len(rows),
                        keys=rows[i:i+8],batch=True))
    update(0)
    with ProcessPoolExecutor(2)as pool:
        for i,(k,observations)in enumerate(pool.map(check_one,m.items(),chunksize=20),1):
            if observations:
                stats[k]=observations
            if i%100==0:
                update(i)
                if i%1000==0:print(i,k,len(stats),flush=True)
    save(Path("ends.json"),stats)
    update(len(rows))
    print(len(stats),list(stats)[:24])

if __name__=="__main__":
    main()
