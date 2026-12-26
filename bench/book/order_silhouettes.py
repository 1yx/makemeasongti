"""Physical cross-font observations from the frozen raw rows.

Normalize to the ink rectangle of each *whole* glyph. Locate the same
parts using only occupied area, independently of pen direction and index.
Retain all pairwise overlaps and endpoints. A drawing primitive can be a
fraction of a stroke. A high overlap alone does not determine its order.
"""
from base64 import b64decode
import math
import zlib

import cv2
import numpy as np

from engine.outlines import parse
from order_witness import OUT, INPUT, packet, read, save, digest


SIZE = 113
MARGIN = 6


def mm(value):
    return round(float(value), 4)


def point(p):
    return [mm(v) for v in p]


def frame(paths):
    all_points = np.vstack(paths)
    a = all_points.min(axis=0)
    b = all_points.max(axis=0)
    if (b <= a).any():
        raise ValueError("整字墨框缺少宽度或高度")
    return np.r_[a, b]


def norm(p, box):
    return (np.asarray(p) - box[:2]) * 100. / (box[2:] - box[:2])


def polygon_masks(shapes, original=None):
    # Raw Make Me a Hanzi and AnimCJK paths and Song outlines use y-up units.
    rings = [[a * [1, -1] for a, *_ in parse(s)] for s in shapes]
    if not all(rings):
        raise ValueError("无法解析笔画轮廓")
    box = frame([a * [1, -1] for a, *_ in parse(original)] if original
                else [q for paths in rings for q in paths])
    masks = np.zeros((len(shapes), SIZE, SIZE), np.uint8)
    for target, paths in zip(masks, rings):
        lines = [np.rint((norm(p, box) + MARGIN) * 16).astype(np.int32) for p in paths]
        cv2.fillPoly(target, lines, 1, shift=4)
    return masks, box


def red_masks(row):
    points = []
    for mark, item in zip(row["marks"], row["masks"], strict=True):
        raw = zlib.decompress(b64decode(item))
        area = np.unpackbits(np.frombuffer(raw, np.uint8)).reshape(80, 80)
        xy = np.column_stack(np.where(area))[:, ::-1]
        if len(xy) != int(mark[6]):
            raise ValueError("红墨点数变化")
        points.append(xy)
    box = frame(points)
    masks = np.zeros((len(points), SIZE, SIZE), np.uint8)
    for target, xy in zip(masks, points):
        # Integrate the area of each original pixel, not just its rounded center.
        lo = np.rint(norm(xy-.5, box) + MARGIN).astype(int)
        hi = np.rint(norm(xy+.5, box) + MARGIN).astype(int)
        for (x1, y1), (x2, y2) in zip(lo, hi):
            target[y1:y2+1, x1:x2+1] = 1
    return masks, box


def axes_masks(lines):
    ink = [np.asarray(s)*[1, -1] for s in lines]
    box = frame(ink)
    masks = np.zeros((len(ink), SIZE, SIZE), np.uint8)
    for img, line in zip(masks, ink):
        path = np.rint((norm(line, box) + MARGIN) * 16).astype(np.int32)
        cv2.polylines(img, [path], False, 1, 3, shift=4)
    return masks, box


def pen_measure(mask, line, box):
    pts = np.column_stack(np.where(mask))[:, ::-1] - MARGIN
    if not len(pts):
        raise ValueError("空的笔画")
    row = dict(area=len(pts), center=point(pts.mean(0)),
               bbox=point([*pts.min(0), *pts.max(0)]))
    if line is not None:
        x = norm(np.asarray(line)*[1, -1], box)
        d = x[-1]-x[0]
        length = np.hypot(*np.diff(x, axis=0).T).sum()
        row.update(start=point(x[0]), end=point(x[-1]), vector=point(d),
                   length=mm(length), chord=mm(np.hypot(*d)/max(length, 1e-6)))
    return row


class Body:
    def __init__(self, masks, box, lines=None):
        self.masks = masks
        self.box = box
        self.rows = [pen_measure(mask, lines[i] if lines is not None else None, box)
                     for i, mask in enumerate(masks)]
        # Whole-ink overlap at two fixed blurs compensates for different weights.
        # Index, category, catalog names, and stroke traces are absent here.
        arrays = []
        for width in (1.7, 3.8):
            pixels = [cv2.GaussianBlur(m.astype(np.float32), (0, 0), width) for m in masks]
            a = np.vstack([m.reshape(1, -1) for m in pixels])
            arrays.append(a/np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 1e-6))
        self.ink = np.hstack(arrays) / math.sqrt(2.)

    def export(self):
        return dict(frame=point(self.box), strokes=self.rows)


def angle(a, b):
    if "vector" not in a or "vector" not in b:
        return None
    u, v = np.array(a["vector"]), np.array(b["vector"])
    length = np.hypot(*u) * np.hypot(*v)
    return None if length < 1.e-4 else mm(np.dot(u, v) / length)


def pairs(source, target):
    m = source.ink @ target.ink.T
    ix = np.argsort(-m, axis=1)
    reverse = m.argmax(axis=0)
    links = []
    for i, indices in enumerate(ix):
        j = int(indices[0])
        a = source.rows[i]
        b = target.rows[j]
        back = int(reverse[j])
        partner = target.rows[i] if i < len(target.rows) else None
        candidates = [int(t)+1 for t in indices[:3]]
        links.append(dict(i=i+1, j=j+1, back=back+1, top=candidates,
                          overlap=mm(m[i,j]), next=mm(m[i,indices[1]]) if len(indices)>1 else 0.,
                          as_numbered=mm(m[i,i]) if partner else None,
                          direction=angle(a, b), numbered_direction=angle(a, partner) if partner else None,
                          centers=point(np.subtract(b["center"], a["center"]))))
    return dict(matrix=[[mm(x) for x in row] for row in m], links=links,
                source_unmatched=[r["i"] for r in links if r["back"] != r["i"]],
                target_unmatched=[i+1 for i, back in enumerate(reverse) if ix[back,0] != i])


def observe(doc):
    song = Body(*polygon_masks(doc["document"]["strokes"], doc["ink"]),
                doc["document"]["medians"])
    models = dict(song=song.export())
    others = {}
    gf = None
    if doc["red"]:
        gf = Body(*red_masks(doc["red"]))
        models["red"] = gf.export()
        others["song_red"] = pairs(song, gf)
    if doc["kage"]:
        lines = [item[3] for item in doc["kage"]["segments"]]
        raw = Body(*axes_masks(lines), lines)
        models["raw"] = raw.export()
        others["song_raw"] = pairs(song, raw)
    if doc["mapped"]:
        lines = doc["mapped"]
        mapped = Body(*axes_masks(lines), lines)
        models["mapped"] = mapped.export()
        others["song_mapped"] = pairs(song, mapped)
    external = {}
    for name, ref in doc["examples"].items():
        model = Body(*polygon_masks(ref["strokes"]), ref["medians"])
        data = dict(**model.export(), song=pairs(song, model))
        if gf is not None:
            data["red"] = pairs(model, gf)
        external[name] = data
    return dict(character=doc["char"], source_sha256=doc["source_sha256"],
                reference=doc["ref"], reference_sha256=doc["ref_sha256"],
                coordinate_system="各字整体墨框归一至100×100，左上为原点，向右向下为正",
                models=models, comparisons=others, external=external)


def measure(n, keys):
    collected = {}
    for k in keys:
        p = packet(INPUT, k)
        row = read(p)
        try:
            detail = observe(row)
        except Exception as e:
            raise ValueError("测量失败 " + k) from e
        detail["input_sha256"] = digest(p)
        save(packet(OUT/"evidence", k), detail)
        collected[k] = detail
    print(n, len(collected), "GF", sum("red" in v["models"] for v in collected.values()), flush=True)
