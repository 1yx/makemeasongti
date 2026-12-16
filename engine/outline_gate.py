"""Compare a cut against the leave-one-character-out atlas distribution."""

import atexit
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from shapely.errors import GEOSException
from shapely.geometry import box

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bench.stroke_summary import visible, svg_path
from engine.contour_model import register, fit, score, diagram


class OutlineGate:
    def __init__(self, path, excluded, donors=None):
        with np.load(path) as bank:
            meta = json.loads(bank["meta"].item())
            self.classes = meta["classes"]
            self.roles = meta["roles"]
            self.vectors = meta["vectors"]
            self.verticals = meta["verticals"]
            if (
                meta.get("version") != 5
                or meta["excluded"] != excluded
                or (donors is not None and set(self.classes) != set(donors))
            ):
                raise ValueError("outline bank mismatch")
        self.records = [(np.asarray(p), w) for p, w in meta["records"]]
        self.labels = meta["labels"]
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

    def compare(self, k, name, vec, g, line):
        ids = self.independent(k, name, vec)
        refs = [[self.labels[j][0], self.labels[j][3]] for j in ids]
        row = dict(samples=len(ids), features=vec, references=refs, model="atlas-v5")
        if len(ids) < 2:
            # Display the visible part even if this class has no independent
            # references. The measurement alone cannot approve the stroke.
            if name == "撇":
                try:
                    body, cuts = visible(
                        g, line, tuple(v == "有" for v in vec[3:]), vec[0]
                    )
                    if cuts:
                        row["visible_path"] = svg_path(
                            [np.asarray(body.exterior.coords)]
                        )
                    row["unscored_pie"] = register(body, vec[0], vec)[1]
                except (ValueError, GEOSException):
                    return dict(row, reason="笔段或覆盖区无法可靠定位")
            return dict(row, reason="缺少同类样本" if not ids else "仅有一笔独立样本")
        try:
            model = self.model(ids, vec[0])
        except (ValueError, GEOSException):
            return dict(row, reason="同类轮廓无法稳定对齐")
        flags = tuple(v == "有" for v in vec[3:])
        try:
            poly, cuts = visible(g, line, flags, vec[0])
            if cuts:
                row["visible_path"] = svg_path([np.asarray(poly.exterior.coords)])
            record = register(poly, vec[0], vec)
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
            print(json.dumps(dict(verticals=self.verticals)), file=self.worker.stdin)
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
            json.dumps(dict(k=k, seq=seq, paths=paths, lines=lines)),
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
                # The paired horizontal fold meeting a frame at its corner
                # cannot on its own mask an incorrectly cut stem head.
                if (
                    name == "竖"
                    and self.roles[k][i - 1]
                    in ("口部左竖", "日部左竖", "田部左竖", "目部左竖", "冂部左竖")
                    and vec[3] == "有"
                    and i < len(seq)
                    and seq[i][0].startswith("横折")
                ):
                    x, y, X, Y = g.bounds
                    cap = g.intersection(box(x, y + 0.75 * (Y - y), X, Y))
                    if not any(
                        p.distance(cap) < 2
                        for j, p in enumerate(final)
                        if j not in (i - 1, i) and not p.is_empty
                    ):
                        vec[3] = "无"
                metrics = self.compare(k, name, vec, g, line)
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
