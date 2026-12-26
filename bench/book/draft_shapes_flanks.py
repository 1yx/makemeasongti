"""Measure short inward cuts in stem flanks, without exporting font points."""
from draft_shapes import OUT, BOOK, read, write
from draft_shapes_plates import load_source
from draft_shapes_geometry import LineString, Polygon, parse, shape, PX, pieces_at_y

def inspect():
    q = read(OUT / "queue.json")
    labels = read(BOOK / "data/catalog.json")["characters"]
    result = {}
    for k,ids in read(OUT / "focus.json").items():
        row = q[k]
        if row["browser_modified"]:
            continue
        g = load_source(k, row)
        names = [v[0] for v in labels[k]["sequence"]]
        for idx in ids:
            if names[idx-1] not in ("竖","竖钩"):
                continue
            a = shape(parse(g["strokes"][idx-1]))
            line = LineString(g["medians"][idx-1])
            for neighbor in ids:
                if names[neighbor-1] != "横":
                    continue
                b = shape(parse(g["strokes"][neighbor-1]))
                if a.distance(b) > .02:
                    continue
                l,bot,r,top = a.bounds
                pts = list(a.exterior.simplify(.18).coords)[:-1]
                n = len(pts)
                flanks = []
                for i,p in enumerate(pts):
                    if b.distance(Polygon([pts[(i-1)%n],p,pts[(i+1)%n]])) > .1:
                        continue
                    lo,hi = sorted((pts[(i-1)%n],pts[(i+1)%n]),key=lambda pt:pt[1])
                    side = 1 if (lo[0]+hi[0])/2 < line.centroid.x else -1
                    h,d = hi[1]-lo[1], side*(p[0]-.5*(lo[0]+hi[0]))
                    triangle = Polygon([lo,p,hi])
                    samples = [pieces_at_y(a,t) for t in (hi[1]+2*PX,lo[1]-2*PX)]
                    flank = [s[0].bounds[0 if side==1 else 2] for s in samples if len(s)==1]
                    drift = max(abs(flank[0]-hi[0]),abs(flank[1]-lo[0])) if len(flank)==2 else 999
                    flanks.append([round(u,2) for u in (h,d,abs(lo[0]-hi[0]),triangle.area,triangle.difference(b).area,
                        triangle.intersection(a).area,drift)])
                result.setdefault(k,[]).append(dict(shaft=idx,bar=neighbor,
                    aspect=round((top-bot)/(r-l),3),axis=round(line.bounds[2]-line.bounds[0],2),flanks=flanks))
    write(OUT / "flank-comparison.json", result)

if __name__ == "__main__":
    inspect()
