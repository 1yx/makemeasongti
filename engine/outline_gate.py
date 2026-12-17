"""Compare a cut against the leave-one-character-out atlas distribution."""

import atexit
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from shapely.errors import GEOSException
from shapely.geometry import LineString

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bench.stroke_summary import visible, svg_path
from engine.contour_model import register, fit, score, diagram
from engine import exposed_edges


class OutlineGate:
    def __init__(self, path, excluded, donors=None):
        with np.load(path) as bank:
            meta = json.loads(bank["meta"].item())
            self.classes = meta["classes"]
            self.roles = meta["roles"]
            self.vectors = meta["vectors"]
            if (
                meta.get("version") != 9
                or meta["excluded"] != excluded
                or (donors is not None and set(self.classes) != set(donors))
            ):
                raise ValueError("outline bank mismatch")
        self.records = [(np.asarray(p), w) for p, w in meta["records"]]
        self.labels = meta["labels"]
        self.edges = meta["edges"]
        self.members = defaultdict(list)
        for j, (_, name, vec, _) in enumerate(self.labels):
            self.members[name, tuple(vec)].append(j)
        self.models = {}
        self.worker = None

    def independent(self, k, name, vec):
        return tuple(
            j
            for j in self.members.get((name, tuple(vec)), ())
            if self.labels[j][0] != k
        )

    def model(self, ids, form):
        if ids not in self.models:
            self.models[ids] = fit([self.records[j] for j in ids], form)
        return self.models[ids]

    def preview(self, k, name, vec):
        return diagram(self.model(self.independent(k, name, vec), vec[0]))

    def compare_candidates(self, k, name, vec, g, line, neighbors=None):
        # A seam is not evidence that the entire serif disappeared.
        hidden = [i for i in (1, 2) if vec[i + 2] == "有"]
        opts = {} if neighbors is None else {"neighbors": neighbors}
        initial = self.compare(k, name, vec, g, line, **opts)
        if "头部右伸" in initial.get("ends", {}):
            hidden = [i for i in hidden if i != 1]
        choices = [vec]
        if hidden:
            for n, v in self.members:
                if (
                    n == name
                    and list(v) != list(vec)
                    and all(v[i] == vec[i] for i in range(5) if i not in hidden)
                ):
                    choices.append(list(v))
        rows = [initial] + [self.compare(k, name, v, g, line, **opts) for v in choices[1:]]
        best = min(
            rows,
            key=lambda r: (
                bool(r["reason"]),
                r["samples"] < 2,
                # A better shaft score cannot identify a fully hidden serif.
                r is not initial and not r["reason"],
                r.get("local", float("inf")),
                r.get("whole", float("inf")),
            ),
        )
        if hidden:
            best["unobservable"] = [
                "头部衬线" if i == 1 else "尾部衬线" for i in hidden
            ]
            best["inferred"] = vec
            best["candidates"] = [
                dict(features=r["features"], samples=r["samples"], reason=r["reason"])
                for r in rows
            ]
        return best

    def compare(self, k, name, vec, g, line, neighbors=None):
        ids = self.independent(k, name, vec)
        refs = [[self.labels[j][0], self.labels[j][3]] for j in ids]
        row = dict(samples=len(ids), features=vec, references=refs, model="atlas-v9")
        # A foreign horizontal bar must not disappear into a trimmed tail.
        # Compare the full terminal span with the descending arm before cutting.
        if name == "横折" and vec[4] == "有":
            x, y, X, Y = g.bounds
            h = Y - y

            def width(t):
                section = g.intersection(
                    LineString([(x - 1, y + t * h), (X + 1, y + t * h)])
                )
                return section.length

            shaft = np.median([width(f) for f in (0.28, 0.35, 0.42)])
            if shaft > 0 and max(width(f) for f in (0.015, 0.04, 0.07)) > shaft * 1.8:
                return dict(row, reason="横折末端异常展宽")
        flags = tuple(v == "有" for v in vec[3:])
        try:
            poly, cuts = visible(g, line, flags, vec[0])
            if cuts:
                row["visible_path"] = svg_path([np.asarray(poly.exterior.coords)])
                values, _ = exposed_edges.measure(g, poly, cuts, vec, neighbors)
                row["ends"] = values
                edges = getattr(self, "edges", None)
                limits = exposed_edges.fit([edges[j] for j in ids]) if edges else {}
                reason = exposed_edges.check(values, limits, vec)
                if reason:
                    return dict(row, reason=reason)
        except (ValueError, GEOSException):
            return dict(row, reason="笔段或覆盖区无法可靠定位")
        if len(ids) < 2:
            # Display the visible part even if this class has no independent
            # references. The measurement alone cannot approve the stroke.
            if name == "撇":
                try:
                    row["unscored_pie"] = register(poly, vec[0], vec)[1]
                except (ValueError, GEOSException):
                    return dict(row, reason="笔段或覆盖区无法可靠定位")
            return dict(row, reason="缺少同类样本" if not ids else "仅有一笔独立样本")
        try:
            model = self.model(ids, vec[0])
        except (ValueError, GEOSException):
            return dict(row, reason="同类轮廓无法稳定对齐")
        try:
            record = register(poly, vec[0], vec, name)
            return dict(row, **score(model, record, vec[0]))
        except (ValueError, GEOSException):
            return dict(row, reason="笔段或覆盖区无法可靠定位")

    def close(self):
        if self.worker:
            self.worker.stdin.close()
            self.worker.wait()
            self.worker.stdout.close()
            self.worker = None
            atexit.unregister(self.close)

    def check(self, k, seq, final, matches, guides):
        if not len(seq) == len(final) == len(guides) > 0:
            raise ValueError("incomplete cut")
        if self.worker is None:
            self.worker = subprocess.Popen(
                ["node", str(Path(__file__).with_name("classify_cut.mjs"))],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                text=True,
            )
            atexit.register(self.close)
        valid = [
            g.geom_type == "Polygon"
            and not g.is_empty
            and not g.interiors
            and g.is_valid
            for g in final
        ]
        # Invalid strokes remain blocked. Their remaining ink can still
        # supply contact context for neighbours.
        paths = [
            svg_path(
                [
                    np.asarray(p.exterior.coords)
                    for p in getattr(g, "geoms", [g])
                    if p.geom_type == "Polygon" and not p.is_empty
                ]
            )
            or "M -10 -10 L -9 -10 L -9 -9 Z"
            for g in final
        ]
        lines = [np.asarray(l).tolist() for l in guides]
        print(
            json.dumps(dict(k=k, seq=seq, paths=paths)),
            file=self.worker.stdin,
            flush=True,
        )
        vectors = json.loads(self.worker.stdout.readline())
        sources = {
            s: label
            for m in matches
            for s, label in zip(m["slots"], m.get("outline_classes", []))
        }
        result = []
        for i, ((name, *_), vec, g, line) in enumerate(
            zip(seq, vectors, final, lines, strict=True), 1
        ):
            if not valid[i - 1]:
                metrics = dict(reason="空笔、断裂或孔洞")
            elif not vec:
                metrics = dict(reason="轮廓分类证据不足")
            else:
                metrics = self.compare_candidates(
                    k, name, vec, g, line,
                    [p for j, p in enumerate(final, 1) if j != i and valid[j-1]],
                )
                vec = metrics["features"]
            result.append(
                dict(
                    stroke=i,
                    name=name,
                    subclass=" · ".join(vec) if vec else None,
                    source_class=sources.get(i),
                    **metrics,
                )
            )
        return result
