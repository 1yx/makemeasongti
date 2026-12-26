"""Locate detached old SVG rectangles grouped away from their own stroke."""
from bench.book.review_clean import cleanup
from bench.book.review_clean import quadratic
from bench.book.review_evidence import poly
from bench.book.review_join import segments,end,from_edges
from bench.book.review_cap import within
from shapely.geometry import Point
from math import dist
from bench.book.review_ragged import ROOT,existing,allowed,read,sha,write

def distant(path):
    if path.count(" M ")<7:
        return
    clean,count=cleanup(path)
    if not count:
        return
    contour=poly(clean)
    a=[end(segments("M "+p)[0])for p in path.split(" M ")[1:]]
    far=[p for p in a if contour.distance(Point(p))>18]
    if len(far)<7:
        return
    longest=max(dist(p,q)for p in far for q in far)
    if longest<12:
        return
    return dict(units=count,disconnected=len(far),extent=round(longest,3),
                locations=[far[0],far[-1]],removed=clean)


def restore_subcurve(path,curves):
    """Rejoin a quadratic split before its endpoint by a short chord."""
    edges=segments(path)
    for n,e in enumerate(edges):
        if e[0]!="Q":
            continue
        a=end(edges[n-1])
        f=edges[n:]+edges[:n]
        for start,b,original in curves:
            if start!=a or end(e)==b or dist(end(e),b)>22:
                continue
            center=tuple(map(float,original[1][:2]))
            control=tuple(map(float,e[1][:2]))
            if dist(start,center)<2:
                continue
            t=dist(start,control)/dist(start,center)
            if not .25<t<1 or dist(control,tuple((1-t)*x+t*y for x,y in zip(start,center)))>.0001:
                continue
            if dist(quadratic(a,center,b,t),end(e))>.0001:
                continue
            last=next((z for z,v in enumerate(f[1:6],1)if end(v)==b),None)
            if last and all(v[0]=="L"and dist(end(v),b)<23 for v in f[1:last+1]):
                return from_edges([original,*f[last+1:]]),[a,end(e),b]
    return path,None


def restore_set(g,paths,traces,shapes,cleanup,arcs,modified,events):
    owners={i:detail for i,path in enumerate(g["strokes"]) if (detail:=distant(path))}
    if not owners:
        return
    changes={}
    details={}
    for i,old in cleanup.items():
        if old["removed_squares"]:
            k=i-1
            u,span=restore_subcurve(paths[k],arcs["curves"])
            if not within([u],[traces[k]]):
                return
            changes[k]=u
            if span:
                details[i]=span
    for i,u in changes.items():
        paths[i]=u
        shapes[i]=poly(u)
        modified.add(i)
    for i,data in owners.items():
        data.pop("removed")
        events.append(dict(kind="清理脱离笔身的成组方格，保留原轮廓",strokes=[i+1],
                           units=data,restored_quadratics=details,same_set=sorted(cleanup)))


def run():
    found={}
    files,_=existing()
    for k,path in files.items():
        assert allowed(path)
        g=read(path)
        data={}
        for i,u in enumerate(g["strokes"],1):
            row=distant(u)
            if row:
                row.pop("removed")
                data[i]=row
        if data:
            found[k]=dict(source=str(path),source_sha256=sha(path.read_bytes()),data=data)
    write(ROOT/"review19/rectangles.json",found)
    print(len(files),len(found),"".join(found))

if __name__=="__main__":
    run()
