"""Recover isolated vector stroke locations from the printed GF 0023 table.

Run from the repository root. Uses pdftocairo and the official TSV + PDF.
No candidate glyphs, alignment scores, or segmentation data are read. A page
is written only if each printed code agrees and every highlighted outline can
be assigned to one unambiguous printed slot in the page's drawing order.
"""
import argparse
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path
import re
from statistics import median
import subprocess
import xml.etree.ElementTree as ET

import cv2
import numpy as np

from order_cells import PDF, ROOT, STANDARD, rows

cv2.setNumThreads(1)
OUTPUT = ROOT / "standard-vector"
CACHE = ROOT / "order2/cache"
LINK = "{http://www.w3.org/1999/xlink}href"
SCALE = 4      # Same local coordinate system as the 288 dpi raster table.
SAMPLES = 3    # Oversample only one isolated PDF paint operation at a time.
EXTENT = 56
SUBPIXEL = 16
CURVE = np.arange(1, 17, dtype=float)[:, None]/16
BASIS = np.hstack(((1-CURVE)**3, 3*(1-CURVE)**2*CURVE, 3*(1-CURVE)*CURVE**2, CURVE**3))


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def save(path, val):
    temp = path.with_suffix(".writing")
    temp.write_text(json.dumps(val, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
    temp.replace(path)


def fetch(n, cache):
    path = CACHE / f"{n}.svg.gz"
    if cache and path.is_file():
        return gzip.decompress(path.read_bytes())
    return subprocess.check_output(["pdftocairo", "-svg", "-f", str(n), "-l", str(n), str(PDF), "-"])


def red(fill):
    if not fill or not fill.startswith("rgb("):
        return False
    r, g, b = map(float, re.findall(r"[\d.]+", fill))
    return r > 90 and g < 5 and 45 < b < 65


def overlapping_bounds(path, clips, offset):
    """A PDF may contain invisible operations under disjoint nested clips.

    A Bézier curve lies inside the box of all its control points. Disjoint
    boxes therefore prove this paint cannot contribute any visible ink.
    """
    if not clips:
        return True
    lo = [-float("inf")]*2
    hi = [float("inf")]*2
    for i, d in enumerate((path, *clips)):
        controls = [float(a) for a in re.findall(r"-?\d+(?:\.\d+)?", d)]
        for j in (0,1):
            delta = 0 if i else offset[j]
            lo[j] = max(lo[j], min(controls[j::2])+delta)
            hi[j] = min(hi[j], max(controls[j::2])+delta)
            if hi[j] <= lo[j]:
                return False
    return True


def vectors(svg):
    """Follow glyph references and clip stacks, each in PDF point coordinates."""
    root = ET.fromstring(svg)
    defs = {e.get("id"):e for e in root.iter() if e.get("id")}

    def visit(e, clips=(), ink=False, offset=(0., 0.)):
        tag = e.tag.rsplit("}", 1)[-1]
        if tag == "defs":
            return
        clip = e.get("clip-path")
        if clip:
            paths = [q.get("d") for q in defs[clip[5:-1]] if q.get("d")]
            if len(paths) != 1:
                raise ValueError("未识别的 PDF 裁剪组")
            clips += (paths[0],)
        if e.get("fill"):
            ink = red(e.get("fill"))
        if ink and e.get("transform"):
            raise ValueError("未处理的红色轮廓变换")
        if ink and tag == "use":
            pos = (float(e.get("x","0"))+offset[0], float(e.get("y","0"))+offset[1])
            yield from visit(defs[e.get(LINK)[1:]], clips, True, pos)
        elif ink and tag == "path":
            if overlapping_bounds(e.get("d"), clips, offset):
                yield e.get("d"), clips, offset
        else:
            for child in e:
                yield from visit(child, clips, ink, offset)
    yield from visit(root)


def rings(path):
    """Sample cubic outline pieces without combining neighbouring PDF cells."""
    for chunk in path.split("M")[1:]:
        pts = []
        for cmd, args in re.findall(r"([LC])([^LCZ]*)", "L"+chunk):
            a = np.fromstring(args, sep=" ").reshape(-1,2)
            if cmd == "L":
                pts.extend(a)
            elif cmd == "C":
                pts.extend(BASIS @ np.vstack([pts[-1], a]))
        if len(pts) >= 3:
            yield np.asarray(pts)


def slot_centers(entries, painted):
    """Locate the centers of the actual printed glyphs, independent of the digits.

    PDF clip masks commonly carry the stroke while the underlying rectangular
    paint gives the full glyph's bounding box. The text grid has a different
    pitch, so use repeated paint rectangles within the same printed row. Fall
    back to the page's measured pitch for rows with fewer than two rectangles.
    """
    page_pitch = []
    line_data = []
    p = 0
    for _, slots in entries:
        by_y = defaultdict(list)
        for y, x, _ in slots:
            src, clips, _ = painted[p]
            p += 1
            center = None
            if clips:
                points = np.concatenate(list(rings(src)))
                if len(points) == 4 and len(set(points[:,0])) == len(set(points[:,1])) == 2:
                    center = tuple(points.mean(axis=0))
            by_y[y].append((x, center))
        lines = []
        for y, row in by_y.items():
            rects = [(j, pt) for j, (_,pt) in enumerate(row) if pt is not None]
            slopes = [(q[0]-r[0])/(j-i) for j,q in rects for i,r in rects if i<j]
            page_pitch.extend(slopes)
            lines.append((y, row, rects, slopes))
        line_data.append(lines)
    if not page_pitch:
        raise ValueError("缺少字框间距证据")
    step = median(page_pitch)
    result = []
    for lines in line_data:
        glyph = []
        for y, row, rects, slopes in lines:
            stride = median(slopes) if slopes else step
            x0 = median([q[0]-j*stride for j,q in rects]) if rects else None
            y0 = median([q[1] for _,q in rects]) if rects else None
            glyph.append((row[0][0], y, x0, y0, len(row), stride))
        base_x = [u-x for x,y,u,v,length,stride in glyph if u is not None]
        base_y = [v-y for x,y,u,v,length,stride in glyph if v is not None]
        for x,y,u,v,length,stride in glyph:
            if u is None:
                u = x + (median(base_x) if base_x else 0)
                v = y + (median(base_y) if base_y else -15)
            result.extend((u+j*stride,v) for j in range(length))
    return result


def mark(v, slot, center_override=None):
    source, clips, pos = v
    y, x, _ = slot
    # A larger-than-cell canvas detects shifted or partially cropped marks.
    # Only this stroke's own paint and clipping paths are allowed inside.
    center = np.rint(np.array([x, y])*SCALE)
    origin = center - [EXTENT, EXTENT+60]
    if center_override is not None:
        center = np.array(center_override)*SCALE
        if abs(center[0]-x*SCALE)>32 or abs(center[1]-(y*SCALE-60))>20:
            raise ValueError(f"字框与印刷数字位置不一致 {slot}")
        origin = center-EXTENT
    shape = (2*EXTENT*SAMPLES, 2*EXTENT*SAMPLES)
    mask = np.zeros(shape, dtype=np.uint8)
    for j, path in enumerate((source, *clips)):
        shift = np.array(pos if j == 0 else (0,0))*SCALE - origin
        contours = [np.rint((p*SCALE + shift)*SAMPLES*SUBPIXEL).astype(np.int32)
                    for p in rings(path)]
        if not contours:
            raise ValueError("空的红色路径或裁剪轮廓")
        if j == 0:
            cv2.fillPoly(mask, contours, 1, shift=4)
        else:
            part = np.zeros_like(mask)
            cv2.fillPoly(part, contours, 1, shift=4)
            mask &= part
    x0, y0, w, h = cv2.boundingRect(mask)
    if not w or not h or x0 == 0 or y0 == 0 or x0+w == shape[1] or y0+h == shape[0]:
        raise ValueError(f"印刷单元位置或边界异常 {slot} {x0,y0,w,h}")
    stats = cv2.moments(mask[y0:y0+h, x0:x0+w], binaryImage=True)
    count = stats["m00"]
    xs = np.array([x0 + stats["m10"]/count, x0, x0+w-1])/SAMPLES + 26-EXTENT
    ys = np.array([y0 + stats["m01"]/count, y0, y0+h-1])/SAMPLES + 42-EXTENT
    return [round(float(f),2) for pair in zip(xs,ys) for f in pair] + [round(count/SAMPLES**2,2)]


def page(job):
    n, entries, cache, aligned, out = job
    try:
        painted = list(vectors(fetch(n, cache)))
        expected = sum(len(slots) for _, slots in entries)
        if len(painted) != expected:
            raise ValueError(f"红色路径数 {len(painted)} 与规范笔数 {expected} 不同")
        centers = slot_centers(entries, painted) if aligned else [None]*expected
        pos = 0
        result = {}
        for k, slots in entries:
            measured = []
            for slot in slots:
                measured.append(mark(painted[pos], slot, centers[pos]))
                pos += 1
            result[k] = dict(page=n, marks=measured)
        save(out/f"{n}.json", result)
        return n, len(result), pos, None
    except Exception as exc:
        return n, 0, 0, f"{type(exc).__name__}: {exc}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=2)
    parser.add_argument("--cache", action="store_true", help="使用此 PDF 的临时矢量页缓存")
    parser.add_argument("--glyph-centers", action="store_true", help="按印刷字框校正数字栏与字框的间距差")
    parser.add_argument("--out", type=Path, default=OUTPUT)
    args = parser.parse_args()
    by_page = defaultdict(list)
    chars = set()
    for k, n, slots in rows():
        if k in chars:
            raise ValueError("规范表单字重复")
        chars.add(k)
        by_page[n].append((k, slots))
    if len(chars) != 8105:
        raise ValueError("规范表索引不完整")
    args.out.mkdir(exist_ok=True, parents=True)
    jobs = [(n, entries, args.cache, args.glyph_centers, args.out) for n,entries in by_page.items()]
    stats = dict(pages=0, characters=0, strokes=0, errors={}, pdf_sha256=digest(PDF),
                 table_sha256=digest(STANDARD), position_source="GF0023 PDF 矢量路径及所属裁剪边界",
                 anchor="字框" if args.glyph_centers else "数字")
    with ProcessPoolExecutor(max_workers=args.jobs) as workers:
        for n, chars_count, strokes, err in workers.map(page, jobs, chunksize=3):
            if err:
                print(n, err, flush=True)
                stats["errors"][str(n)] = err
            else:
                stats["pages"] += 1
                stats["characters"] += chars_count
                stats["strokes"] += strokes
            if n % 100 == 0:
                print(n, stats["characters"], len(stats["errors"]), flush=True)
    save(ROOT/"order2"/("aligned_summary.json" if args.glyph_centers else "vector_summary.json"), stats)
    print(stats["characters"], stats["strokes"], "errors", len(stats["errors"]))
    if stats["errors"]:
        raise ValueError("未能还原全部规范页")


if __name__ == "__main__":
    main()
