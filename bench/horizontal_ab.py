"""Read-only vector vs sampled decomposition on the frozen 4426 horizontal archive.
Run .venv/bin/python -m bench.horizontal_ab from v2.
"""

import hashlib
import itertools
import json
from collections import Counter
from pathlib import Path

from bench.font_bugs import FontBugs, inspection_path
from bench.horizontal_bridges import FONT
from bench.horizontal_edges import DEST, dump
from bench.horizontal_vectors import (
    EPS,
    Segment,
    angle,
    cross,
    dot,
    main_path,
    paths,
    point,
)

OUT = DEST.parent / "horizontal-ab"
TURN = 24  # Same visible corner threshold as A. Never used for acceptance.


class Native:
    """Index original vector spans. Endpoints alone cannot prove a curve match."""

    def __init__(self, path, font_sha256=None, registry=None):
        self.source = {"font_sha256": font_sha256, "path": path}
        self.registry = registry
        self.nodes = set()
        self.lines = []
        self.curves = set()
        for loop in paths(path):
            for s in loop:
                self.nodes.add(tuple(point(s.a)))
                if s.c is not None:
                    self.curves.update([s, s.reverse()])
                if s.c is None or (
                    abs(cross(s.direction, s.c - s.a)) <= EPS * abs(s.direction)
                    and dot(s.c - s.a, s.b - s.c) >= 0
                ):
                    self.lines.append(s)

    def trace(self, s):
        if s.c is not None:
            yield s._replace(source="Q" if s in self.curves else "?")
            return
        d = s.direction / abs(s.direction)
        length = abs(s.direction)
        spans = []
        for t in self.lines:
            if abs(cross(d, t.a - s.a)) > EPS or abs(cross(d, t.b - s.a)) > EPS:
                continue
            lo, hi = sorted((dot(t.a - s.a, d), dot(t.b - s.a, d)))
            lo = max(0, lo)
            hi = min(length, hi)
            if hi - lo > EPS:
                spans.append((lo, hi, "L" if t.c is None else "Q"))
        # A long rail can alternate between exposed ink and several crossings.
        last = 0

        def at(t):
            if t <= EPS:
                return s.a
            if t >= length - EPS:
                return s.b
            return s.a + t * d

        for lo, hi, kind in sorted(spans):
            if hi <= last + EPS:
                continue
            if lo > last + EPS:
                yield Segment(at(last), at(lo))
                last = lo
            yield Segment(at(last), at(hi), source=kind)
            last = hi
        if length > last + EPS:
            yield Segment(at(last), s.b)


def bridges(v):
    """Only span a gap between aligned original flanks. Record every kink."""
    n = len(v)
    for i, left in enumerate(v):
        if left.source == "?" or v[(i + 1) % n].source != "?":
            continue
        j = i + 1
        while v[j % n].source == "?":
            j += 1
        right = v[j % n]
        a = left.tangent(True)
        b = right.tangent()
        gap = right.a - left.b
        if abs(gap) < EPS or dot(gap, a) <= 0 or dot(gap, b) <= 0:
            continue
        if max(angle(a, b), angle(gap, a), angle(gap, b)) >= TURN:
            continue
        if abs(gap.real) < abs(gap.imag):
            continue
        chain = [v[k % n] for k in range(i, j + 1)]
        turns = [
            round(angle(u.tangent(True), w.tangent()), 3)
            for u, w in itertools.pairwise(chain)
        ]
        yield [(k % n) for k in range(i + 1, j + 1)], turns


def partition(path, native):
    v = [s for t in main_path(path) for s in native.trace(t)]
    n = len(v)
    join_angles = [angle(v[i - 1].tangent(True), s.tangent()) for i, s in enumerate(v)]
    cuts = {i for i, a in enumerate(join_angles) if a >= TURN}
    gaps = []
    for indices, turns in bridges(v):
        cuts.difference_update(indices)
        gaps.append([point(v[indices[0]].a), point(v[indices[-1]].a), turns])
    # Identify the return from the curved terminal to the lower rail, even
    # where the tangent is continuous. Do not split an oblique lift's body.
    xs = [s.a.real for s in v]
    mid = (max(xs) + min(xs)) / 2
    # Find the last curve-to-rail join on the right. A lift can have a
    # curved lower body followed by a straight continuation. Require that
    # the curve actually turns away from the rail when traced backwards.
    for i, s in enumerate(v):
        if s.a.real <= mid or s.c is not None or angle(s.direction, -1) > TURN:
            continue
        prev = v[i - 1]
        if prev.c is not None:
            j = i - 1
            while i - j < n and v[j - 1].c is not None and v[j - 1].direction.real <= 0:
                j -= 1
            if angle(v[j].tangent(), s.direction) >= TURN or (
                v[j - 1].direction.real <= 0
                and angle(v[j - 1].direction, s.direction) >= TURN
                and v[j - 1].direction.imag < 0
            ):
                cuts.add(i)
        elif (
            prev.source == "?" and s.source == "L" and tuple(point(s.a)) in native.nodes
        ):
            # A flattened remainder in the draft can end at the original
            # rail anchor. Require a turn within that same remainder.
            j = i - 1
            while i - j < n and v[j].source == "?" and v[j].direction.real <= 0:
                j -= 1
            if (
                i - j >= 4
                and angle(v[j + 1].direction, s.direction) >= TURN
                and (v[j].c is not None or v[j].direction.real > 0)
            ):
                cuts.add(i)
    # A shallow bevel leaves a distinct original L/L junction on the top.
    if len(cuts) <= 4:
        for i, s in enumerate(v):
            p = v[i - 1]
            if (
                p.direction.real > 0
                and abs(p.direction.imag) < EPS
                and s.direction.real > 0
                and s.direction.imag < 0
                and v[(i + 1) % n].c is not None
                and s.a.real > mid
            ):
                cuts.add(i)
    if len(cuts) < 4:
        raise ValueError("转角不足")
    order = sorted(cuts)

    def score(i):
        d = v[order[(i + 1) % len(order)]].a - v[order[i]].a
        return (
            d.real > 0 and abs(d.imag) < EPS,
            d.real > 0 and abs(d.imag) <= 0.72 * d.real,
            d.real,
        )

    start = max(range(len(order)), key=score)
    order = order[start:] + order[:start]
    edges = []
    for i, j in zip(order, order[1:] + order[:1]):
        edges.append(v[i:j] if i < j else v[i:] + v[:j])
    return edges, gaps


def contact_intrusions(edges, ink, number, *, horizontal=True):
    # For a bent internal seam, look for a straight neighbor edge linking
    # both original anchors. Only report a lens actually occupied twice.
    from shapely import get_parts
    from shapely.geometry import Polygon

    from engine.outlines import parse, shape

    spans = [s for edge in edges for s in edge]
    if not any(s.source != "?" for s in spans):
        return []
    first = next(i for i, s in enumerate(spans) if s.source != "?")
    spans = spans[first:] + spans[:first]
    result = []
    for i, left in enumerate(spans):
        if left.source == "?":
            continue
        j = i + 1
        while j < len(spans) and spans[j].source == "?":
            j += 1
        gap = spans[i + 1 : j]
        if len(gap) < 2 or any(s.c is not None for s in gap):
            continue
        a, b = left.b, gap[-1].b
        if abs(a - b) < EPS or (
            horizontal and abs(a.real - b.real) > abs(a.imag - b.imag) * 2
        ):
            continue
        pts = [point(a)] + [point(s.b) for s in gap]
        lens = Polygon([(p.real, p.imag) for p in [a] + [s.b for s in gap]]).buffer(0)
        if not lens.is_valid or lens.area <= EPS:
            continue
        for num, other in enumerate(ink, 1):
            if num == number:
                continue
            if not any(
                s.c is None
                and min(abs(s.a - a) + abs(s.b - b), abs(s.a - b) + abs(s.b - a)) < EPS
                for loop in paths(other)
                for s in loop
            ):
                continue
            overlap = (
                shape(parse(ink[number - 1]))
                .intersection(shape(parse(other)))
                .intersection(lens)
            )
            if overlap.area > EPS:
                polygons = [
                    [[round(x, 4), round(y, 4)] for x, y in piece.exterior.coords]
                    for piece in get_parts(overlap)
                    if piece.geom_type == "Polygon"
                ]
                result.append([num, pts, round(overlap.area, 4), polygons])
    return result


def compare(r, native, number):
    old = [p[0] for p in r["parts"]]
    anchors = {tuple(p) for p in old}
    missed = len(anchors - native.nodes)
    try:
        raw_edges, gaps = partition(r["path"], native)
        issues = (
            native.registry.match(native.source, r["path"]) if native.registry else []
        )
        edges = raw_edges
        if issues:
            # Only count boundaries on the diagnostic copy. Keep original
            # bridge turns and original adjacent-ink intersections.
            edges, _ = partition(inspection_path(r["path"], issues), native)
    except ValueError as exc:
        return {
            "error": str(exc),
            "missed": missed,
            "edges": [],
            "gaps": [],
            "overlap": [],
            "status": "未定位",
        }
    new = [point(e[0].a) for e in edges]
    ns = {tuple(p) for p in new}
    if ns == anchors:
        status = "一致" if old == new else "顺序变化"
    elif len(new) == len(old):
        status = "分界变化"
    else:
        status = "增边" if len(new) > len(old) else "减边"

    # At a relocated ④→⑤ join, distinguish Q→native L from Q→untraced.
    origin = None
    if (
        len(old) == len(new) == 6
        and r["lower"] == 4
        and old[4] != new[4]
        and edges[3][-1].source == "Q"
        and edges[3][-1].c is not None
    ):
        origin = edges[4][0].source
    return {
        **({"fontBugs": issues, "rawCount": len(raw_edges)} if issues else {}),
        "status": status,
        "missed": missed,
        "origin": origin,
        "edges": [[s.wire() for s in e] for e in edges],
        "gaps": gaps,
        "overlap": contact_intrusions(raw_edges, r["ink"], number),
    }


def run():
    idx = json.loads((DEST / "index.json").read_text())
    OUT.mkdir(exist_ok=True)
    items = sorted(
        (i, k, gid, n) for gid, g in enumerate(idx["groups"]) for k, i, n in g["items"]
    )
    stats = Counter()
    rows = []
    font_sha = set()
    registry = FontBugs()
    batch = idx["batch"]
    digest = hashlib.sha256((DEST / "index.json").read_bytes())
    last = None
    for pos in range(0, len(items), batch):
        raw = (DEST / f"{pos // batch}.json").read_bytes()
        digest.update(raw)
        records = json.loads(raw)
        results = []
        for j, ((i, k, gid, n), r) in enumerate(
            zip(items[pos : pos + batch], records, strict=True)
        ):
            assert i == pos + j and n == len(r["parts"])
            char, number = k.split("-")
            if char != last:
                f = FONT / f"{ord(char):x}.json"
                if not f.exists():
                    f = Path("data/font-inputs") / f.name
                meta = json.loads(f.read_text())
                assert meta["char"] == char
                font_sha.add(meta["font_sha256"])
                native = Native(meta["path"], meta["font_sha256"], registry)
                last = char
            res = compare(r, native, int(number))
            res.update(key=k, old=r["parts"], raw=meta["path"], path=r["path"])
            results.append(res)
            peak = max((max(g[2]) for g in res["gaps"]), default=0)
            rows.append(
                [
                    k,
                    gid,
                    n,
                    len(res["edges"]),
                    res["status"],
                    res["missed"],
                    peak,
                    len(res["overlap"]),
                    len(res["gaps"]),
                    r.get("review", {}).get("approved"),
                    res.get("origin"),
                    any(
                        hit["neighbor"] == lens[0] and hit["inside"] > 0
                        for lens in res["overlap"]
                        for spans in r["contacts"].values()
                        for hit in spans
                    ),
                ]
            )
            stats[res["status"]] += 1
        dump(OUT / f"{pos // batch}.json", results)
    dump(
        OUT / "index.json",
        {
            "items": rows,
            "groups": [g["features"] for g in idx["groups"]],
            "snapshot": idx["snapshot"],
            "batch": batch,
            "sha": digest.hexdigest(),
            "fonts": sorted(font_sha),
            "turn": TURN,
        },
    )
    print(stats)
    print(
        "overlap",
        sum(bool(r[7]) for r in rows),
        "gaps",
        sum(bool(r[8]) for r in rows),
        "sharp",
        sum(r[6] >= TURN for r in rows),
    )
    publish()


def publish():
    html = Path(__file__).with_suffix(".html")
    if html.exists():
        (OUT.parent / "horizontal-ab.html").write_text(html.read_text())
        home = OUT.parent / "index.html"
        if home.exists():
            text = home.read_text()
            if 'href="horizontal-ab.html"' not in text:
                home.write_text(
                    text.replace(
                        "</h1>",
                        '</h1><a href="horizontal-ab.html">横画拆边对照 ↗</a>',
                        1,
                    )
                )


if __name__ == "__main__":
    run()
