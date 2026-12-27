"""Decode absolute SVG path commands and reconstruct the filled shape."""

import re

import numpy as np
from shapely.geometry import Polygon


def parse(s):
    loops = []
    for path in re.findall("M[^M]*", s):
        pts = []
        nodes = []
        lines = []
        for cmd, args in re.findall("([MLQC])([^MLQCZ]+)", path):
            v = np.array(
                [float(x) for x in re.findall(r"-?[\d.]+(?:[eE][+-]?\d+)?", args)]
            ).reshape(-1, 2)
            if cmd == "M":
                pts.append(v[0])
            elif cmd == "L":
                lines.append((pts[-1], v[0]))
                pts.append(v[0])
            else:
                p = pts[-1]
                for i in range(1, 25):
                    t = i / 24
                    u = 1 - t
                    pts.append(
                        u * u * p + 2 * u * t * v[0] + t * t * v[1]
                        if cmd == "Q"
                        else u**3 * p + 3 * u * u * t * v[0] + 3 * t * t * u * v[1] + t**3 * v[2]
                    )
            nodes.append(len(pts) - 1)
        if len(pts) < 3:
            continue
        if np.linalg.norm(pts[-1] - pts[0]) < 0.001:
            pts.pop()
            nodes.pop()
        else:
            lines.append((pts[-1], pts[0]))
        # Closing a path can leave just a line with no filled area.
        if len(pts) < 3:
            continue
        p = np.array(pts)
        poly = Polygon(p).buffer(0)
        if poly.area < 2:
            continue
        loops.append((p, poly, lines, p[nodes]))
    return loops


def shape(ls):
    out = Polygon()
    for _, polygon, _, _ in ls:
        out = out.symmetric_difference(polygon)
    return out
