"""Classify the actual cut, then compare whole silhouettes and local sections."""

import atexit
import json
import subprocess
from collections import defaultdict
from pathlib import Path
import numpy as np
from outline_bank import SIZE, mask


class OutlineGate:
    def __init__(self, path, excluded, donors):
        with np.load(path) as bank:
            meta = json.loads(bank["meta"].item())
            self.classes = meta["classes"]
            self.roles = meta["roles"]
            if meta["excluded"] != excluded or set(self.classes) != set(donors):
                raise ValueError("outline bank mismatch")
            self.images = bank["images"]
            self.areas = np.bitwise_count(self.images).sum(1)
            self.aspects = bank["aspects"]
        self.labels = meta["labels"]
        groups = defaultdict(list)
        for i, (k, j, name, label) in enumerate(self.labels):
            groups[name, label].append(i)
        self.groups = {key: np.array(indices) for key, indices in groups.items()}
        self.worker = None

    def compare(self, k, name, label, g):
        ids = self.groups.get((name, label))
        if ids is None:
            return dict(reason="缺少同类样本")
        img, aspect = mask([np.asarray(g.exterior.coords)])
        delta = np.bitwise_count(self.images[ids] ^ np.packbits(img)).sum(1)
        scores = delta / (self.areas[ids] + img.sum()) + 0.055 * abs(
            self.aspects[ids] - aspect
        )
        order = [j for j in np.argsort(scores)[:32] if self.labels[ids[j]][0] != k][:10]
        if not order:
            return dict(reason="缺少独立样本")
        refs = np.unpackbits(self.images[ids[order]], axis=1).reshape(-1, SIZE, SIZE)
        # Eight cross-sections include both ends. One witness must fit all of them.
        axis = 1 if aspect > 0 else 2

        def strips(a):
            return a.sum(axis).reshape(len(refs), 8, -1).sum(2)

        local = (strips(refs ^ img) / np.maximum(90, strips(refs + img))).max(1)
        frame = label in ("口部左竖", "日部左竖", "田部左竖", "目部左竖", "冂部左竖")
        whole_limit, local_limit = (0.11, 0.087) if frame else (0.29, 0.48)
        worst = np.maximum(scores[order] / whole_limit, local / local_limit)
        j = int(worst.argmin())
        c, i, *_ = self.labels[ids[order[j]]]
        return dict(
            reference=c,
            slot=i + 1,
            whole=round(float(scores[order[j]]), 4),
            local=round(float(local[j]), 4),
            limits=[whole_limit, local_limit],
            reason=(
                "整体差异"
                if scores[order[j]] > whole_limit
                else "局部差异"
                if local[j] > local_limit
                else ""
            ),
        )

    def close(self):
        if self.worker:
            self.worker.stdin.close()
            self.worker.wait()
            self.worker.stdout.close()
            self.worker = None
            atexit.unregister(self.close)

    def check(self, k, seq, final, matches):
        if not len(seq) == len(final) > 0:
            raise ValueError("incomplete cut")
        if self.worker is None:
            self.worker = subprocess.Popen(
                ["node", str(Path(__file__).with_name("classify_cut.mjs"))],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                text=True,
            )
            atexit.register(self.close)
        paths = [
            "M "
            + " L ".join(f"{x} {y}" for x, y in list(g.exterior.coords)[:-1])
            + " Z"
            if g.geom_type == "Polygon" and g.area and not g.interiors
            else None
            for g in final
        ]
        print(
            json.dumps(dict(k=k, seq=seq, paths=paths)),
            file=self.worker.stdin,
            flush=True,
        )
        labels = json.loads(self.worker.stdout.readline())
        sources = {
            s: label
            for m in matches
            for s, label in zip(m["slots"], m.get("outline_classes", []))
        }
        result = []
        for i, ((name, *_), label, g) in enumerate(
            zip(seq, labels, final, strict=True), 1
        ):
            role = self.roles[k][i - 1]
            expected = role or label
            metrics = (
                self.compare(k, name, expected, g)
                if label
                else dict(reason="空笔、断裂或孔洞")
            )
            result.append(
                dict(
                    stroke=i,
                    name=name,
                    subclass=expected,
                    actual=label,
                    source_class=sources.get(i),
                    **metrics,
                )
            )
        return result
