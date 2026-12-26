"""Locate a measured side relative to the persisted median, in font coordinates."""

from itertools import pairwise
from math import atan2, degrees

from bench.horizontal_vectors import EPS, angle, dot

SIMPLE = {"横", "竖", "撇", "平撇", "捺", "平捺", "点", "平点", "提"}
DIRECTIONS = ("右", "右上", "上", "左上", "左", "左下", "下", "右下")


def role(name, features, index, edges, median):
    f, head, tail, _, _ = features
    n = len(edges)
    if name == "横":
        lower = min(
            range(n),
            key=lambda j: edges[j]["path"][-1][1] - edges[j - 1]["path"][-1][1],
        )
        if index == 0:
            return "上缘"
        if index == lower:
            return "下缘"
        if index > lower:
            if index == n - 1:
                return "左端"
            return "头部衬线" if head != "无" else "起笔过渡"
        if tail == "有" and lower == 4:
            return ("上升边", "下降边", "尾部回收")[index - 1]
        return "右端"
    p = complex(*edges[index - 1]["path"][-1][1:3])
    q = complex(*edges[index]["path"][-1][1:3])
    mid = (p + q) / 2
    pts = [complex(*v) for v in median]

    def distance(pair):
        a, b = pair
        d = b - a
        return abs(a + max(0, min(1, dot(mid - a, d) / abs(d) ** 2)) * d - mid)

    lines = [(a, b) for a, b in pairwise(pts) if abs(b - a) > EPS]
    if not lines:
        return "中线待查"
    a, b = min(lines, key=distance)
    d = b - a
    if min(angle(q - p, d), angle(p - q, d)) <= 35:
        direction = DIRECTIONS[round(degrees(atan2(d.imag, d.real)) / 45) % 8]
        if name == "竖" and direction == "下":
            return "右缘" if dot(d, q - p) > 0 else "左缘"
        if name in {"点", "平点"} or f == "类似点":
            return "点身左缘" if dot(d, q - p) > 0 else "点身右缘"
        forward = dot(d, q - p) > 0
        if direction == "下":
            return "竖段右缘" if forward else "竖段左缘"
        if direction == "右":
            return "横段上缘" if forward else "横段下缘"
        if direction == "左下":
            return "斜段右缘" if forward else "斜段左缘"
        if direction == "右下":
            return "斜段上缘" if forward else "斜段下缘"
        return "沿中线前行" if forward else "沿中线回行"
    if (a, b) == lines[0] or (a, b) == lines[-1]:
        if abs(mid - pts[0]) < abs(mid - pts[-1]):
            return "起笔过渡" if head == "无" else "头部衬线区"
        if name.endswith("钩") and not f.startswith("类似"):
            return "钩端过渡"
        return "收笔过渡" if tail == "无" else "尾部衬线区"
    return "笔身过渡" if name in SIMPLE else "折弯过渡"
