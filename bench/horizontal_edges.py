"""Explore edge decompositions, using archived labels with the rising head correction.

Run with .venv/bin/python -m bench.horizontal_edges. No production verdict changes.
"""

import itertools
import json
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point, Polygon
from shapely.geometry.polygon import orient

from bench.font_bugs import FontBugs, inspection_path
from bench.geometry_catalog import publish_catalog
from bench.horizontal_bridges import FONT, generate_bridges
from bench.horizontal_vectors import edge_segments, prefix, sampled_segments
from bench.short_horizontal import PAGE, calibrate, measure_edge, references
from engine.admission import digest, read
from engine.outlines import parse, shape

TURN = 24
DEST = PAGE / "horizontal-edges"
BATCH = 64


def partition(points, turn=TURN):
    """Clockwise chains between corners. A tangent return needs an extra join."""
    poly = Polygon(points)
    if not poly.is_valid or not poly.area:
        raise ValueError("轮廓无效")
    p = np.array(orient(poly, sign=-1).exterior.coords[:-1])
    p = p[np.any(p != np.roll(p, 1, axis=0), axis=1)]
    d = np.roll(p, -1, axis=0) - p
    a = np.degrees(np.arctan2(d[:, 1], d[:, 0]))
    change = (a - np.roll(a, 1) + 180) % 360 - 180
    cuts = np.flatnonzero(abs(change) >= turn)
    # A shallow bevel can leave only three conspicuous corners. Retain
    # joins of long straight runs as well, even when the turn is small.
    if len(cuts) == 3:
        run = abs(d[:, 0]) > 0.08 * np.ptp(p[:, 0])
        cuts = np.union1d(
            cuts, np.flatnonzero((run & np.roll(run, 1)) & (abs(change) > 1))
        )
    if len(cuts) < 3:
        raise ValueError("无法定位笔身")
    # A short upper rail may have less horizontal span than its serif.
    spans = np.roll(p[cuts], -1, axis=0) - p[cuts]
    dx, dy = spans.T
    horizontal = (dx > 0) & (abs(dy) <= 1e-5 * dx)
    suitable = (dx > 0) & (abs(dy) <= 0.72 * dx)
    if not suitable.any():
        raise ValueError("无法定位上缘")
    cuts = np.roll(
        cuts,
        -int(np.argmax(np.where(horizontal if horizontal.any() else suitable, dx, 0))),
    )
    x = p[cuts, 0]
    bottom = int(np.argmax(x - np.roll(x, -1)))
    if not 1 < bottom < len(cuts) - 1:
        raise ValueError("上下缘无法分离")
    corners = list((cuts - cuts[0]) % len(p)) + [len(p)]
    p = np.roll(p, -int(cuts[0]), axis=0)
    p = np.vstack([p, p[0]])
    # Locate a convex rightmost tip after a rising shoulder. The curve
    # returning to the bottom can meet the rail with zero change of angle.
    join = False
    tail = p[corners[bottom]] - p[corners[bottom - 1]]
    bevel = bottom == 2 and tail[0] > abs(tail[1])
    if (bottom >= 3 and change[cuts[1]] > 0) or bevel:
        start, end = corners[bottom : bottom + 2]
        tip = p[start]
        side = p[start : end + 1]
        # A tilted stroke can turn down at the tip and still move a
        # little to the right. Measure along its upper rail instead.
        top = p[corners[1]] - p[0]
        at_tip = np.max((p - tip) @ top) <= 1e-5 * np.linalg.norm(top)
        if at_tip and len(side) > 2:
            ref = side[-1] - side[0]
            diff = np.diff(side, axis=0)
            j = int(np.argmax(-diff[:, 0]))
            v = diff[j]
            if -v[0] > 0.08 * abs(ref[0]) and abs(v[1]) < 0.5 * abs(v[0]):
                # Walk back along consecutive collinear rail fragments.
                dist = abs((side - side[j]) @ np.array([-v[1], v[0]])) / np.linalg.norm(
                    v
                )
                while j > 0 and dist[j - 1] < 1e-5 and diff[j - 1, 0] < 0:
                    j -= 1
                if j and dist[0] > 1e-5:
                    corners.insert(bottom + 1, start + j)
                    bottom += 1
                    join = True
    return [p[i : j + 1] for i, j in itertools.pairwise(corners)], bottom, join


def describe(part):
    v = part[-1] - part[0]
    L = np.linalg.norm(v)
    offset = (part - part[0]) @ np.array([-v[1], v[0]]) / L
    dev = float(abs(offset).max())
    # Distinguish genuinely collinear samples from a bent chain. Keep
    # the measured deviation rather than assigning a pass/fail threshold.
    return [
        round(float(np.degrees(np.arctan2(v[1], v[0]))), 2),
        round(dev, 4),
        round(float(L), 4),
    ]


def flank_status(points, width, cap, segments):
    m = measure_edge(2, points, width, cap, segments=segments)
    return {
        k: m[k] for k in ("bow", "ok", "segments", "smooth", "maxTurn", "joinAngles")
    } | {"line": m["lineOK"], "n": len(points)}


def decompose(path, cap=None):
    loops = parse(path)
    if len(loops) != 1:
        raise ValueError("主轮廓数量异常")
    parts, lower, join = partition(loops[0][0])
    flank = None
    if (
        lower in (3, 4)
        and parts[1][-1, 1] > parts[1][0, 1]
        and parts[2][-1, 1] < parts[2][0, 1]
    ):
        width = parts[0][0, 1] - parts[lower][-1, 1]
        if width > 0 and cap is not None:
            try:
                flank = flank_status(
                    parts[2], width, cap, edge_segments(path, parts[2])
                )
            except ValueError:
                # An edge cut between vector nodes cannot be certified.
                pass
    return {
        "parts": [p.round(4).tolist() for p in parts],
        "geometry": [describe(p) for p in parts],
        "lower": lower,
        "join": join,
        "bow": None if flank is None else round(100 * flank["bow"], 4),
        "flank": flank,
    }


def contact_spans(part, neighbors):
    """Intersect with neighbor ink, keeping common boundaries and intrusion separate."""
    line = LineString(part)
    spans = []
    for i, poly in neighbors:
        if line.distance(poly) > 0.002:
            continue
        hit = line.intersection(poly.buffer(0.002))
        if hit.length < 0.15:
            continue
        for seg in getattr(hit, "geoms", [hit]):
            if seg.length < 0.15:
                continue
            start = line.project(Point(seg.coords[0]))
            end = line.project(Point(seg.coords[-1]))
            if end <= start:
                continue
            common = seg.intersection(poly.boundary.buffer(0.002)).length
            spans.append(
                {
                    "neighbor": i,
                    "path": np.asarray(seg.coords).round(4).tolist(),
                    "start": start / line.length,
                    "end": end / line.length,
                    "inside": round(max(0, seg.length - common), 3),
                }
            )
    return sorted(spans, key=lambda s: s["start"])


def compare_prefix(points, stop, width, cap, segments=None):
    """No extrapolation across a seam; measure only the continuous edge from the peak."""
    line = LineString(points)
    length = stop * line.length
    if length <= 0.01 or width <= 0:
        return None
    positions = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    nearest = int(np.argmin(abs(positions - length)))
    if abs(positions[nearest] - length) < 0.01:
        exposed = points[: nearest + 1]
    else:
        exposed = np.vstack(
            [points[positions < length], line.interpolate(length).coords[0]]
        )

    if len(exposed) < 2:
        return None
    if segments is None:
        segments = sampled_segments(points)
    visible = prefix(segments, complex(*exposed[-1]))
    return {
        "whole": flank_status(points, width, cap, segments),
        "visible": flank_status(exposed, width, cap, visible),
    }


def contacts(result, features, strokes, i, cap):
    if "有" not in features[3:] or not result["parts"]:
        return {}
    parts = result["parts"]
    bottom = result["lower"]
    others = [(j, shape(parse(s))) for j, s in enumerate(strokes, 1) if i != j]
    matches = {}
    if features[3] == "有":
        for j in range(bottom + 1, len(parts)):
            matches[j] = contact_spans(parts[j], others)
    if features[4] == "有":
        # For a serifed tail start at the peak, excluding the ascending
        # shoulder and crossings in the horizontal body.
        peak = max(range(1, bottom), key=lambda j: parts[j][0][1])
        for j in range(peak, bottom):
            hits = contact_spans(parts[j], others)
            if hits:
                matches[j] = hits
        if (
            features[2] == "有"
            and peak == 2
            and result.get("flank")
            and matches.get(peak)
            and matches[peak][0]["start"] > 0.01
        ):
            width = parts[0][0][1] - parts[bottom][-1][1]
            points = np.asarray(parts[peak])
            segments = edge_segments(strokes[i - 1], points)
            result["compare"] = compare_prefix(
                points, matches[peak][0]["start"], width, cap, segments
            )
    return matches


def inspect_edges(path, cap, source, registry):
    issues = registry.match(source, path)
    if not issues:
        return decompose(path, cap)
    raw = decompose(path, cap)
    result = decompose(inspection_path(path, issues), cap)
    result["fontBugs"] = issues
    result["rawCount"] = len(raw["parts"])
    # Keep the real stroke rails for bridge analysis. The measuring chord
    # must never supply evidence for contact or smoothness.
    result["rawRails"] = {}
    for issue in issues:
        index = 0 if issue["rail"] == "upper" else result["lower"]
        rail = result["rawRails"].setdefault(str(index), result["parts"][index].copy())
        a, b, c = np.asarray(issue["points"]).round(4).tolist()
        for j in range(1, len(rail)):
            if rail[j - 1 : j + 1] == [a, c]:
                rail.insert(j, b)
                break
        else:
            # Do not suppress an unrelated corner at a rail boundary.
            return raw
    return result


def archive(snapshot):
    for k, entry in read(snapshot / "results.json").items():
        if entry["state"] != "通过":
            continue
        folder = Path(entry["folder"])
        qa = read(folder / "detail" / f"{k}-qa.json")
        raw = (folder / "glyphs" / f"{k}.json").read_bytes()
        verdict = qa["verdict"]
        if verdict["verdict"] != "machine_pass" or verdict["glyph_sha256"] != digest(
            raw
        ):
            raise ValueError(f"{k} 验收记录不符")
        g = json.loads(raw)
        checks = qa["shape_checks"]
        # The snapshot and its verdict stay immutable. Recheck only missing
        # rising-bar serifs with the current classifier and the full glyph.
        missing = [
            a["stroke"]
            for a in checks
            if a["name"] == "横" and (a.get("features") or [])[:2] == ["类似提", "无"]
        ]
        corrections = set()
        if missing:
            seq = [[a["name"]] for a in sorted(checks, key=lambda a: a["stroke"])]
            response = subprocess.run(
                ["node", "engine/classify_cut.mjs"],
                input=json.dumps({"seq": seq, "paths": g["strokes"]}) + "\n",
                check=True,
                text=True,
                capture_output=True,
            )
            vectors = json.loads(response.stdout)
            corrections = {
                i for i in missing if (vectors[i - 1] or [])[:2] == ["类似提", "有"]
            }
        for a in checks:
            if a["name"] == "横":
                i = a["stroke"]
                features = list(a["features"])
                if i in corrections:
                    features[1] = "有"
                yield (
                    k,
                    i,
                    g["strokes"][i - 1],
                    g["medians"][i - 1],
                    tuple(features),
                    g["strokes"],
                    verdict["glyph_sha256"],
                )


def dump(file, data):
    file.write_text(
        json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    )


def generate(records, snapshot):
    DEST.mkdir(parents=True, exist_ok=True)
    reviews = {
        (r["char"], r["stroke"], r["sha256"]): r
        for r in read(Path("data/geometry-steps/horizontal-reviews.json"))
    }
    stats = calibrate(references(Path("build") / snapshot, set()))
    registry = FontBugs()
    last = source = None
    groups = defaultdict(list)
    links = defaultdict(list)
    batch = []

    def flush():
        dump(DEST / f"{idx // BATCH}.json", batch)
        batch.clear()

    for idx, (k, i, path, line, features, strokes, sha) in enumerate(records):
        if last != k:
            file = FONT / f"{ord(k):x}.json"
            if not file.exists():
                file = Path("data/font-inputs") / file.name
            source = read(file) if file.exists() else None
            last = k
        try:
            result = inspect_edges(path, stats["upper"], source, registry)
        except ValueError as error:
            result = {"parts": [], "error": str(error)}
        result["contacts"] = contacts(result, features, strokes, i, stats["upper"])
        if (k, i, sha) in reviews:
            result["review"] = reviews[k, i, sha]
        if result.get("fontBugs"):
            links["已确认字体 BUG"].append(f"{k}-{i}")
        if result.get("compare"):
            links["第 ③ 边部分接触"].append(f"{k}-{i}")
        if result.get("review", {}).get("approved") is False:
            links["人工不通过"].append(f"{k}-{i}")
        groups[features].append([f"{k}-{i}", idx, len(result["parts"])])
        batch.append(
            {
                **result,
                "path": path,
                "median": line,
                "ink": strokes,
            }
        )
        if len(batch) == BATCH:
            flush()
    if batch:
        flush()
    data = []
    for key, items in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        counts = Counter(x[2] for x in items)
        print(key, len(items), counts, flush=True)
        data.append({"features": key, "items": items, "counts": counts})
    dump(
        DEST / "index.json",
        {
            "stats": stats,
            "links": links,
            "groups": data,
            "snapshot": snapshot,
            "batch": BATCH,
            "turn": TURN,
        },
    )
    generate_bridges(DEST)
    if Path(__file__).with_suffix(".html").exists():
        publish()


def publish():
    publish_catalog(DEST)
    (PAGE / "horizontal-edges.html").write_text(
        Path(__file__).with_suffix(".html").read_text()
    )
    home = PAGE / "index.html"
    if home.exists():
        text = home.read_text()
        if 'href="horizontal-edges.html"' not in text:
            home.write_text(
                text.replace(
                    "</h1>",
                    '</h1><a href="horizontal-edges.html">横画五维拆边 ↗</a>',
                    1,
                )
            )


if __name__ == "__main__":
    source = Path("build/dual_current").resolve(strict=True)
    generate(archive(source), source.name)
