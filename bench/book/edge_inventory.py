"""Measure possible residual defects in an edition for manual triage.

Diagnostics for the *entire* inventory, including composite outlines. No
coordinate dumps and no publication decisions. Distances are in display px.
"""
from argparse import ArgumentParser
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import json

from shapely.geometry import LineString
from shapely.ops import unary_union
from shapely import get_coordinates, points, distance

from bench.book.independent import SCALE as PX, read, save
from engine.outlines import parse, shape


def profile(job):
    book, raw = job
    glyph = json.loads(raw)
    k = glyph["char"]
    ink = shape(parse(read(book / "data/font-inputs" / f"{ord(k):x}.json")["path"]))
    stats = Counter()
    flags = []
    strokes = []
    for i, (path, knots) in enumerate(zip(glyph["strokes"], glyph["medians"], strict=True), 1):
        part = shape(parse(path))
        line = LineString(knots)
        strokes.append(part)
        stats["pens"] += 1
        if path.count("M") > 1:
            stats["multiple_loops"] += 1
        if part.geom_type != "Polygon":
            stats["disconnected"] += 1
            detached = sorted((p.area for p in part.geoms), reverse=True)[1:]
            if sum(detached) * PX**2 > 0.1:
                flags.append([i, "分离轮廓", round(sum(detached) * PX**2, 3)])
        if not line.is_simple:
            flags.append([i, "中线自交"])
        if not part.covers(line):
            stats["edge_touch"] += 1
            outside = line.difference(part)
            coords = get_coordinates(outside.segmentize(1.5))
            if len(coords) > 0:
                furthest = float(max(distance(points(coords), part))) * PX
                if furthest > 0.20 or outside.length * PX > 1.0:
                    flags.append([i, "超出笔缘", round(furthest, 3), round(outside.length * PX, 3)])
        # A true return, or a corner with more than 150 degrees between
        # two straight pen movements on a scale larger than a single pixel.
        ab = line.coords
        for a, b, c in zip(ab, ab[1:], ab[2:]):
            x, y = b[0] - a[0], b[1] - a[1]
            u, v = c[0] - b[0], c[1] - b[1]
            left, right = x*x + y*y, u*u + v*v
            if min(left, right)*PX**2 < 1.8 or x*u + y*v >= 0:
                continue
            if (x*u + y*v)**2 > 0.75 * left * right:
                flags.append([i, "急回锋"])
                break
    error = (unary_union(strokes) ^ ink).area * PX**2
    if error > 0.5:
        flags.append([0, "合成墨差", round(error, 3)])
    stats["characters"] += 1
    return k, stats, flags, error


def scan(book, edition, jobs, out):
    stats, issues = Counter(), {}
    largest = 0
    kinds = Counter()
    with ((book / "editions" / edition / "graphics.txt").open(encoding="utf-8") as records,
          ProcessPoolExecutor(max_workers=jobs) as workers):
        tasks = ((book, line) for line in records)
        for k, counts, flags, error in workers.map(profile, tasks, chunksize=24):
            stats.update(counts)
            largest = max(largest, error)
            if flags:
                issues[k] = flags
                kinds.update(t[1] for t in flags)
            if stats["characters"] % 1000 == 0:
                print(stats["characters"], len(issues), flush=True)
    info = dict(edition=edition, scanned=stats, frequent=kinds, max_composite_px2=largest)
    save(out, dict(info, diagnostics=issues))
    print(info, flush=True)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("book", type=Path)
    parser.add_argument("edition")
    parser.add_argument("out", type=Path)
    parser.add_argument("-j", type=int, default=2)
    args = parser.parse_args()
    scan(args.book.resolve(), args.edition, args.j, args.out)
