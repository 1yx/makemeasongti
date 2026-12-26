"""Look for fine filaments on a full-size body in a serialized stroke.

A round probe ranks items for visual review at 100 px. Overlapping
morphological tests may also be used to prepare cuts. These observations
must not decide acceptance.
"""
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from shapely.geometry import LineString,Point
from shapely.ops import nearest_points
from shapely import get_coordinates,points,distance
from engine.outlines import parse,shape
from bench.book.independent import read,save,SCALE as PX
from bench.book.passage import faces


def filaments(parts,paths,ink,radius=.76):
    nib=radius/PX
    for i,(p,path) in enumerate(zip(parts,paths)):
        if not p.is_valid or p.geom_type!="Polygon" or path.length*PX<10:
            continue
        inside=p.buffer(-nib,quad_segs=6)
        if inside.is_empty:
            continue
        # Twice the radius fits well inside the main body. Probe a thin
        # side projection at a distance from all inscribed disks, rather
        # than using the area of the overlap with another pen.
        core=inside.buffer(nib+.30/PX,quad_segs=6)
        if core.covers(p):
            continue
        for fragment in faces(p.difference(core)):
            if fragment.area*PX**2<.15 or fragment.length*PX<2.35:
                continue
            coords=get_coordinates(fragment)
            ext=distance(points(coords),core)
            z=ext.argmax()
            reach=float(ext[z]*PX+.30)
            if reach<1.1:
                continue
            point=Point(coords[z])
            contact=nearest_points(core,point)[0]
            t=path.project(point)
            local=path.interpolate(t)
            along,across=(t*PX,(path.length-t)*PX)
            cell=point.buffer(.32/PX)
            region=[j+1 for j,r in enumerate(parts) if j!=i and r.intersects(cell)]
            origin=path.interpolate(0)
            before=path.interpolate(max(0,t-4/PX))
            after=path.interpolate(min(path.length,t+4/PX))
            has_line=fragment.intersects(path)
            white=fragment.boundary.intersection(ink.boundary.buffer(.25)).length
            yield dict(stroke=i+1,reach=round(reach,3),
                area=round(fragment.area*PX**2,3),near=region,
                width=round(fragment.area*PX**2/(reach-.30),3),
                start=round(along,2),finish=round(across,2),
                axis=round(local.distance(point)*PX,2),
                covered=round(ink.boundary.distance(point)*PX,2),
                side=round(white*PX,2),direct=bool(has_line),
                from_start=round(point.distance(origin)*PX,2),
                core=round(path.distance(contact)*PX,2),
                run=[round((after.x-before.x)*PX,2),round((after.y-before.y)*PX,2)])


def scan(row):
    k,f=row
    current=read(f)
    ink=shape(parse(read(f"data/font-inputs/{ord(k):x}.json")["path"]))
    parts=[shape(parse(s))for s in current["strokes"]]
    traces=[LineString(m)for m in current["medians"]]
    return k,list(filaments(parts,traces,ink))


def survey(files,out,jobs=2):
    stats=Counter()
    results={}
    with ProcessPoolExecutor(jobs)as pool:
        for i,(k,rows) in enumerate(pool.map(scan,files.items(),chunksize=20),1):
            if rows:
                results[k]=rows
                stats.update(len(r["near"])for r in rows)
            if i%1500==0:
                print(i,len(results),stats,flush=True)
    save(out,results)
    print(len(files),len(results),stats,flush=True)
