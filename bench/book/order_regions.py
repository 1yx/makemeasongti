"""Measure the declared split/merge regions, without selecting a candidate.

The input spans are review data tied to the original document and raw external
file hashes. No character or long sequence triggers a rule. Each covered area
is measured against the other font using a common normalized writing box.
"""
from argparse import ArgumentParser

import cv2
import numpy as np

from order_witness import OUT, INPUT, batches, packet, read, save, digest
from order_silhouettes import MARGIN, mm, point, polygon_masks


def chart(masks, document, span):
    lo,hi = span
    if not 1 <= lo <= hi <= len(masks):
        raise ValueError("笔段超出当前笔数")
    area = masks[lo-1:hi].max(axis=0)
    coords = np.column_stack(np.where(area))[:,::-1] - MARGIN
    rows = []
    for i in range(lo,hi+1):
        a = document["medians"][i-1]
        rows.append([i,a[0],a[-1]])
    return area, dict(strokes=span, points=len(coords), center=point(coords.mean(0)),
                      bbox=point([*coords.min(0),*coords.max(0)]), endpoints=rows)


def region(doc, spec):
    lhs = doc["document"]
    rhs = doc["examples"][doc["ref"]]
    a,_ = polygon_masks(lhs["strokes"],doc["ink"])
    b,_ = polygon_masks(rhs["strokes"])
    occupied = [set(),set()]
    results = []
    delta = 0
    for pair in spec:
        x,y,name = pair
        for used,(start,end) in zip(occupied,(x,y)):
            pieces = set(range(start,end+1))
            if used.intersection(pieces):
                raise ValueError("同一笔重复计数")
            used.update(pieces)
        u,p = chart(a,lhs,x)
        v,q = chart(b,rhs,y)
        offset = (y[1]-y[0]) - (x[1]-x[0])
        delta += offset
        # Bidirectional occupied-ink measurements in 100-unit ink coordinates.
        # These are measurements, not an acceptance test.
        d = cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(9,9))
        u4,v4 = cv2.dilate(u,d),cv2.dilate(v,d)
        overlap = dict(song_to_ref=mm(v4[u>0].mean()),ref_to_song=mm(u4[v>0].mean()),
                       raw_iou=mm((u&v).sum()/(u|v).sum()))
        results.append(dict(location=name, song=p, reference=q, difference=offset, ink=overlap))
    if delta != len(rhs["strokes"])-len(lhs["strokes"]):
        raise ValueError("笔数差异与笔段合计不符")
    return results


def collect():
    plan = read(OUT/"spans.json")
    selected = set()
    for k in "".join(batches()):
        document = read(packet(INPUT,k))
        if document["count"] != document["ref_count"]:
            selected.add(k)
    if set(plan) != selected:
        raise ValueError("笔数差异覆盖不全")
    out = {}
    for k, item in plan.items():
        src = packet(INPUT,k)
        doc = read(src)
        if doc["source_sha256"] != item["source_sha256"] or doc["ref_sha256"] != item["ref_sha256"]:
            raise ValueError("笔段观察的版本已变 "+k)
        try:
            result = region(doc,item["regions"])
        except ValueError as error:
            raise ValueError(k) from error
        out[k] = dict(input_sha256=digest(src), regions=result)
    save(OUT/"regions.json", out)
    print(len(out),sum(len(x["regions"]) for x in out.values()))


if __name__ == "__main__":
    ArgumentParser(description=__doc__).parse_args()
    collect()
