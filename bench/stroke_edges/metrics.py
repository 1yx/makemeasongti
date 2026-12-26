"""Exact quadratic sagitta, signed bends and tangent continuity on visible spans."""

from itertools import groupby, pairwise
from math import atan2, degrees

from bench.horizontal_vectors import EPS, angle, cross, dot
from bench.short_horizontal import flank_geometry


def measure(segments):
    chord = segments[-1].b - segments[0].a
    if abs(chord) < EPS:
        raise ValueError("单边折返")
    geom = flank_geometry(None, segments)
    turning = [
        cross(chord, p - segments[0].a) / abs(chord) ** 2
        for s in segments
        for p in (s.b, s.c)
        if p is not None
    ]
    return {
        "dir": round(degrees(atan2(chord.imag, chord.real)), 4),
        "bow": round(100 * geom["bow"], 5),
        "turn": round(geom["maxTurn"], 4),
        "back": any(
            dot(chord, s.tangent(end)) < -EPS * abs(chord)
            for s in segments
            for end in (True, False)
        ),
        "bend": (int(max(turning) > 1e-6) + 2 * int(min(turning) < -1e-6)),
    }


def inspect(chain, neighbors, number):
    spans = [s for seg in chain for s in neighbors.split(seg, number)]
    result = measure(spans)
    result["path"] = [s.wire() for s in spans]
    result["sources"] = sorted({int(s.source) for s in spans if s.source.isdigit()})
    # A shared edge is not shape evidence. Inspect all remaining connected
    # spans, including a visible prefix AND suffix around a partial seam.
    if result["sources"]:
        runs = []
        pos = 0
        for exposed, group in groupby(spans, key=lambda s: not s.source.isdigit()):
            run = list(group)
            if exposed:
                runs.append([pos, len(run), measure(run)])
            pos += len(run)
        result["visible"] = runs
    result["seam"] = round(
        max(
            (
                angle(a.tangent(True), b.tangent())
                for a, b in pairwise(spans)
                if a.source not in ("L", "Q") or b.source not in ("L", "Q")
            ),
            default=0,
        ),
        4,
    )
    return result
