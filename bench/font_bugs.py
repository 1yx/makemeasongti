"""Font-source annotations for the edge study only. Never edit stroke files."""

import json
from hashlib import sha256
from pathlib import Path

from bench.horizontal_vectors import EPS, Segment, main_path, paths

REGISTRY = Path(__file__).resolve().parents[1] / "data/font-bugs.json"


class FontBugs:
    """Match by source version and local geometry. Labels are for reviewers only."""

    def __init__(self, file=REGISTRY):
        doc = json.loads(file.read_text())
        if doc["version"] != 1:
            raise ValueError("未知字体缺陷记录版本")
        self.index = {}
        seen = set()
        for issue in doc["issues"]:
            key = issue["id"]
            if key in seen or issue["type"] != "rail_notch":
                raise ValueError(f"重复编号或不支持的字体缺陷类型 {key}")
            seen.add(key)
            a, b, c = [complex(*p) for p in issue["points"]]
            sign = {"upper": 1, "lower": -1}[issue["rail"]]
            if (
                (c.real - a.real) * sign <= EPS
                or abs(a.imag - c.imag) > EPS
                or abs(a.imag - b.imag) <= EPS
            ):
                raise ValueError(f"缺陷两端必须沿同一水平笔缘排列 {key}")
            version = (issue["font_sha256"], issue["outline_sha256"])
            self.index.setdefault(version, []).append(issue)

    def match(self, source, path):
        if not source:
            return []
        version = (source["font_sha256"], sha256(source["path"].encode()).hexdigest())
        issues = self.index.get(version)
        if not issues:
            return []
        try:
            outline = main_path(path)
            native = [s for loop in paths(source["path"]) for s in loop if s.c is None]
        except ValueError:
            return []
        hits = []
        for issue in issues:
            a, b, c = [complex(*p) for p in issue["points"]]
            # At least one side of the notch must be an actual original line.
            if not any(
                abs(t.a - b) <= EPS and min(abs(t.b - a), abs(t.b - c)) <= EPS
                for s in native
                for t in (s, s.reverse())
            ):
                continue
            for i, s in enumerate(outline):
                t = outline[(i + 1) % len(outline)]
                if s.c is not None or t.c is not None:
                    continue
                if max(abs(s.a - a), abs(s.b - b), abs(t.b - c)) > EPS:
                    continue
                # Never suppress a corner of an adjacent or changed rail.
                flanks = (outline[i - 1], outline[(i + 2) % len(outline)])
                if all(
                    p.c is None
                    and abs(p.direction.imag) <= EPS
                    and p.direction.real * (c.real - a.real) > 0
                    for p in flanks
                ):
                    hits.append(issue)
                break
        return hits


def inspection_path(path, issues):
    """Join just the two confirmed shoulders on a temporary measuring copy."""
    if not issues:
        return path
    loop = main_path(path)
    for issue in issues:
        a, b, c = [complex(*p) for p in issue["points"]]
        for i, s in enumerate(loop):
            t = loop[(i + 1) % len(loop)]
            if (
                s.c is None
                and t.c is None
                and max(abs(s.a - a), abs(s.b - b), abs(t.b - c)) <= EPS
            ):
                loop = loop[i:] + loop[:i]
                loop[:2] = [Segment(s.a, t.b)]
                break

    def xy(p):
        return f"{p.real} {p.imag}"

    commands = [f"M {xy(loop[0].a)}"]
    for s in loop:
        commands.append(f"L {xy(s.b)}" if s.c is None else f"Q {xy(s.c)} {xy(s.b)}")
    return " ".join(commands + ["Z"])
