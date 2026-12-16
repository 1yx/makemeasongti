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
from bench.stroke_summary import SIZE, raster, visible, heatmap, svg_path


class OutlineGate:
    def __init__(self, path, excluded, donors=None):
        with np.load(path) as bank:
            meta = json.loads(bank["meta"].item())
            self.classes = meta["classes"]
            self.roles = meta["roles"]
            self.vectors = meta["vectors"]
            self.verticals = meta["verticals"]
            if (
                meta.get("version") != 2
                or meta["excluded"] != excluded
                or (donors is not None and set(self.classes) != set(donors))
            ):
                raise ValueError("outline bank mismatch")
            self.images = bank["images"]
            self.aspects = bank["aspects"]
        self.labels = meta["labels"]
        self.members = defaultdict(list)
        self.own = defaultdict(list)
        for j, (k, name, vec) in enumerate(self.labels):
            group = (name, tuple(vec))
            self.members[group].append(j)
            self.own[group, k].append(j)
        self.totals = {}
        self.worker = None

    def votes(self, ids):
        total = np.zeros(SIZE * SIZE, np.int32)
        for i in range(0, len(ids), 128):
            total += np.unpackbits(self.images[ids[i : i + 128]], axis=1).sum(
                0, dtype=np.int32
            )
        return total.reshape(SIZE, SIZE)

    def distribution(self, k, name, vec):
        group = name, tuple(vec)
        ids = self.members.get(group, [])
        own = self.own.get((group, k), [])
        count = len(ids) - len(own)
        if count < 2:
            return count, None, None
        if group not in self.totals:
            self.totals[group] = self.votes(ids)
        votes = self.totals[group]
        if own:
            votes = votes - self.votes(own)
            ids = [j for j in ids if self.labels[j][0] != k]
        return count, votes.astype(float) / count, float(np.median(self.aspects[ids]))

    def preview(self, k, name, vec):
        _, freq, _ = self.distribution(k, name, vec)
        return heatmap(freq)

    def compare(self, k, name, vec, g, line):
        count, freq, log_ratio = self.distribution(k, name, vec)
        row = dict(samples=count, features=vec, model="atlas-v2")
        if count < 2:
            return dict(row, reason="缺少同类样本" if not count else "仅有一笔独立样本")
        flags = tuple(v == "有" for v in vec[3:])
        try:
            poly, cuts = visible(g, line, flags)
            rings = [np.asarray(r.coords) for r in [poly.exterior, *poly.interiors]]
            img, wh = raster(rings)
        except (ValueError, GEOSException):
            return dict(row, reason="覆盖区无法可靠裁切")
        # Excess absolute error over the majority contour. A 50/50 split
        # carries no evidence; unanimous pixels carry full weight.
        delta = np.abs(img - freq) - np.minimum(freq, 1 - freq)
        area = img + freq
        whole = delta.sum() / area.sum() + 0.055 * abs(
            float(np.log(wh[0] / wh[1])) - log_ratio
        )
        axis = 1 if log_ratio > 0 else 0

        def strips(a):
            return a.sum(axis).reshape(8, -1).sum(1)

        local = float(
            (strips(delta) / np.maximum(SIZE * SIZE * 0.039, strips(area))).max()
        )
        frame = name == "竖" and vec[0] == "垂竖" and vec[1] == "短" and not flags[0]
        # Allow for natural width variation, but still reject mismatches
        # supported by a large majority of the group.
        spread = float(np.minimum(freq, 1 - freq).sum() / freq.sum())
        limits = (
            (0.11, 0.37)
            if frame
            else (round(0.29 + 0.20 * spread, 4), round(0.48 + 0.24 * spread, 4))
        )
        if cuts:
            row.update(visible_path=svg_path(rings))
        row.update(
            whole=round(float(whole), 4),
            local=round(local, 4),
            limits=list(limits),
            aspect=round(float(np.exp(log_ratio)), 5),
        )
        row["reason"] = (
            "整体差异" if whole > limits[0] else "局部差异" if local > limits[1] else ""
        )
        return row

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
