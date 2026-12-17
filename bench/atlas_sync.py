"""Project saved five-axis decisions onto the atlas and its pinned references."""

from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

from bench.stroke_summary import PRODUCTION, build_summaries


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def replace(path, text):
    with NamedTemporaryFile("w", dir=path.parent, delete=False) as f:
        f.write(text)
    Path(f.name).chmod(0o644)
    Path(f.name).replace(path)


class AtlasSync:
    def __init__(self, out, fresh=False):
        self.out = out
        self.doc = json.loads((out / "atlas.js").read_text().split("=", 1)[1][:-1])
        self.rows = {} if fresh else json.loads(
            (out / "summaries.js").read_text().split("=", 1)[1][:-1]
        )
        self.groups = self.doc["groups"]
        self.index = {(n, tuple(v)): i for i, (n, _, _, v) in enumerate(self.groups)}
        self.revision = None

    def group(self, name, vec):
        key = name, tuple(vec)
        if key not in self.index:
            self.index[key] = len(self.groups)
            form, head, tail, hc, tc = vec
            label = " · ".join([form, head+"头部衬线", tail+"尾部衬线",
                "头部被覆盖" if hc == "有" else "头部未覆盖",
                "尾部被覆盖" if tc == "有" else "尾部未覆盖"])
            rule = "　".join(a+" "+v for a, v in zip(self.doc["axes"], vec, strict=True))
            self.groups.append([name, label, rule, vec])
        return self.index[key]

    def publish(self, review):
        revision = sha256(encode(review).encode()).hexdigest()
        if revision == self.revision:
            return
        glyphs = self.doc["glyphs"]
        for g in glyphs.values():
            for slot, original in g.get("baseGroups", {}).items():
                g["pathsGroups"][int(slot)] = original
            g.pop("rejected", None)
        for key, row in review.get("strokes", {}).items():
            k, i = row["char"], row["stroke"] - 1
            g = glyphs.get(k)
            if not g or g["src"] not in PRODUCTION:
                continue
            if key != f"{k}-{i+1}" or not 0 <= i < len(g["paths"]):
                raise ValueError("无效笔号 " + key)
            if row["fingerprint"] != self.fingerprint(g):
                continue
            old = g["pathsGroups"][i]
            name, _, _, _ = self.groups[old]
            if row["name"] != name:
                raise ValueError("笔名已变化 " + key)
            g.setdefault("baseGroups", {})[str(i)] = old
            g["pathsGroups"][i] = self.group(name, row["features"])
        for k, fp in review.get("rejected", {}).items():
            g = glyphs.get(k)
            if g and g["src"] in PRODUCTION and self.fingerprint(g) == fp:
                g["rejected"] = True
        counts = Counter(
            self.groups[i][0] + "·" + self.groups[i][1]
            for g in glyphs.values() for i in g["pathsGroups"]
        )
        rows = build_summaries(self.doc, self.rows)
        replace(self.out / "summaries.js", "const SUMMARIES=" + encode(rows) + ";")
        replace(self.out / "counts.json", json.dumps(counts, ensure_ascii=False, indent=2))
        self.doc["revision"] = revision
        replace(self.out / "atlas.js", "const ATLAS=" + encode(self.doc) + ";")
        self.rows = rows
        self.revision = revision
        self.stamp = (self.out / "atlas.js").stat().st_mtime_ns

    def fingerprint(self, g):
        paths = [self.doc["paths"][i] for i in g["paths"]]
        return sha256(json.dumps(paths).encode()).hexdigest()
