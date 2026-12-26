"""Record relative positions in public files without loading any Song data.

env DRAFT_REFERENCE_DIR=order15 PYTHONPATH=. .venv/bin/python -B \
    bench/book/order_external_pairs.py
"""
import os
import numpy as np

os.environ.setdefault("DRAFT_REFERENCE_DIR","order15")
from draft_shapes9 import OUT, external, read, sig, write


def vector(lines):
    weights,xy = [],[]
    for line in lines:
        pts=np.asarray(line)
        weights.extend(np.linalg.norm(np.diff(pts,axis=0),axis=1))
        xy.extend((pts[:-1]+pts[1:])*.5)
    return dict(center=np.average(xy,weights=weights,axis=0).round(3).tolist(),raw=lines)


def snapshot(k,n,source):
    d=external(k)
    if source=="GIF":
        m=d["animation"]
        s=m["strokes"][n-1]
        return dict(center=s["marks"][:2],frames=s["count"],area=s["area"],box=s["marks"][2:],
                    increments=s["points"],sha256=m["sha256"],url=m["url"])
    if source=="GF":
        gf=d["red"]
        mark=gf["marks"][n-1]
        return dict(center=mark[:2],box=mark[2:6],area=mark[6],page=gf["page"],
                    origin=gf["origins"][n-1],serial=d["gf"]["id"])
    if source=="KAGE":
        bank=d["kage"]
        slot=read(OUT/read(OUT/"index.json")[k]["origin"])["slots"][n-1]
        segments=slot["kage_segments"]
        return dict(key=bank["key"],segments=segments,
                    **vector([bank["segments"][i-1][3] for i in segments]))
    sample=d["examples"][source]
    return dict(file=sample["path"],line=sample["line"],sha256=sample["sha256"],
                **vector([sample["medians"][n-1]]))


def main():
    data=read(OUT/"pair-sources.json")
    result={}
    for key,group in data.items():
        entries=[]
        for role,first,last in group["pairs"]:
            observations=[]
            for source,k,idx in group["rows"]:
                a,b = idx[first],idx[last]
                pa,pb=snapshot(k,a,source),snapshot(k,b,source)
                dy=pb["center"][1]-pa["center"][1]
                down=source in {"GF","GIF"}
                observations.append(dict(char=k,source=source,first=a,second=b,
                    positive_y="down" if down else "up",top=pa,bottom=pb,
                    vertical_separation=round(dy if down else -dy,3)))
            entries.append(dict(role=role,observations=observations))
        result[key]=dict(notes=group["notes"],pairs=entries)
    write(OUT/"pair-measures.json",dict(rows=result,inputs_sha256=sig(OUT/"pair-sources.json"),
          region_sources_sha256=sig(OUT/"sources.json"),index_sha256=sig(OUT/"index.json")))
    for k,row in result.items():
        for p in row["pairs"]:
            print(k,p["role"],[(z["source"],z["vertical_separation"]) for z in p["observations"]])


if __name__=="__main__":
    main()
