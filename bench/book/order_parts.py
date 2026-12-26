"""Local component-position evidence for glyphs outside the GF index.

Use at most two labeled strokes from the same component at a time. Their
positions come from the highlighted ink in print, never from a generated
Songti reference or the score of the cutting stage. This only suggests
where to inspect and does not decide acceptance.
"""
from argparse import ArgumentParser
from collections import defaultdict
from statistics import median

from order_roll import lookup, read, save, slot, OTHER


def local_pairs(sequence):
    for i,(first,group,start) in enumerate(sequence):
        for j in range(i+1,min(i+4,len(sequence))):
            second,c,end=sequence[j]
            if c!=group or end<=start:
                break
            if end-start==j-i:
                yield i,j,(group,start,first,end,second)


def census(names,paper):
    pairs=defaultdict(list)
    for k,ref in paper.items():
        seq=names[k]["sequence"]
        marks=ref["marks"]
        if len(seq)!=len(marks):
            continue
        for i,j,key in local_pairs(seq):
            a,b=marks[i],marks[j]
            extent=max(max(a[d+2],b[d+2])-min(a[d],b[d]) for d in (2,3))
            if extent>0:
                # PDF vertical coordinates point down, font coordinates up.
                pairs[key].append(((b[0]-a[0])/extent,(a[1]-b[1])/extent,
                                    (k,ref["page"],i+1,j+1)))
    evidence={}
    for key,rows in pairs.items():
        if len(rows)<3:
            continue
        centers=[median(r[d] for r in rows) for d in (0,1)]
        axis=max(range(2),key=lambda d:abs(centers[d]))
        v=centers[axis]
        aligned=[r for r in rows if r[axis]*v>0]
        if len(aligned)<len(rows)*.95 or abs(v)<.19:
            continue
        evidence[key]=(axis,round(v,3),len(aligned),len(rows),aligned[0][2])
    return evidence


def trace(ev,sequence,pairs):
    observations=[]
    for i,j,key in local_pairs(sequence):
        if key not in pairs:
            continue
        d,printed,support,total,example=pairs[key]
        a,b=[ev["strokes"][u]["bbox"] for u in (i,j)]
        v=(b[d]+b[d+2]-a[d]-a[d+2])/2
        extent=max(max(a[t+2],b[t+2])-min(a[t],b[t]) for t in (0,1))
        observations.append(dict(strokes=[i+1,j+1],component=key[0],axis="xy"[d],paper=printed,
                            support=support,total=total,example=example,
                            offset=round(v,2),relative=round(v/extent,3),
                            opposite=printed*v<0 and abs(v)>extent*.04))
    return observations


def main():
    ap=ArgumentParser()
    ap.add_argument("batches",type=int,nargs="+")
    opts=ap.parse_args()
    names,_,_,paper=lookup()
    pairs=census(names,paper)
    for n in opts.batches:
        ev=read(slot(n)/"evidence.json")
        items={k:trace(v,names[k]["sequence"],pairs) for k,v in ev.items()
               if not v["page"] and (not OTHER or v["catalog_code"]==v["code"])}
        save(slot(n)/"part-positions.json",items)
        reverse=[k for k,records in items.items() if any(p["opposite"]for p in records)]
        print(n,len(items),sum(bool(v)for v in items.values()),len(reverse),"".join(reverse),flush=True)


if __name__=="__main__":
    main()
