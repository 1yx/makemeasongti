"""Measure eligible production contours, using atlas groups and no rejected glyphs."""
import json
from collections import Counter
from pathlib import Path

import numpy as np

from bench.stroke_summary import visible
from engine.admission import production_seeds, read, vetoes
from engine.contour_model import register, resample
from engine.outlines import parse, shape


def dot_ratio(poly):
    p = resample(np.array(poly.exterior.coords)[:-1])
    axes = np.linalg.eigh(np.cov(p.T))[1]
    width, length = np.ptp(np.asarray(poly.exterior.coords) @ axes, axis=0)
    return float(width/length)


def audit():
    data = Path("data")
    atlas = json.loads((data/"candidates/stroke_atlas/atlas.js").read_text().split("=",1)[1][:-1])
    pool = production_seeds(data, vetoes(data))
    dots, features = [], []
    counts, errors = Counter(), Counter()
    for k,(file,_,kind) in pool.items():
        glyph = read(file)
        g = atlas["glyphs"][k]
        for i,s in enumerate(glyph["strokes"]):
            assert atlas["paths"][g["paths"][i]] == s
            name = g["seq"][i][0]
            vec = atlas["groups"][g["pathsGroups"][i]][3]
            counts[name] += 1
            if name not in ("点","撇","横撇","横折钩","竖折"):
                continue
            p = shape(parse(s))
            if name == "点":
                dots.append([k,i+1,vec,kind,dot_ratio(p)])
                continue
            try:
                body,_ = visible(p,glyph["medians"][i],tuple(x=="有" for x in vec[3:]),vec[0])
                _,r = register(body,vec[0],vec,name)
                f = r["features"]
                if name == "撇":
                    f["笔身"] = float(np.nanmedian(np.array(r["width"][:3],float)))
                features.append([name,vec,f])
            except (ValueError,TypeError,IndexError):
                errors[name] += 1
    return dict(glyphs=len(pool),counts=counts,errors=errors,dots=dots,features=features)


if __name__ == "__main__":
    out = Path("build/geometry_audit")
    out.mkdir(exist_ok=True)
    result = audit()
    (out/"measurements.json").write_text(json.dumps(result,ensure_ascii=False,allow_nan=False))
    print(result["counts"],result["errors"])
