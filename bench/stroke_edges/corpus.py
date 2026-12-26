"""Frozen inputs, review exclusions and glyph-level parallel decomposition."""

import json
from pathlib import Path

from bench.font_bugs import FontBugs, inspection_path
from bench.horizontal_ab import Native, contact_intrusions
from bench.horizontal_bridges import FONT
from bench.horizontal_edges import DEST
from bench.horizontal_vectors import point
from engine.admission import digest, read, vetoes
from engine.outlines import parse, shape
from engine.stem_audit import stem_risks

from .contact import Neighbors, crossings
from .metrics import inspect
from .partition import decompose


def inputs(snapshot):
    horizontal = read(DEST / "index.json")
    if horizontal["snapshot"] != snapshot.name:
        raise ValueError("请先为同一快照生成横画拆边库")
    labels = {
        key: group["features"]
        for group in horizontal["groups"]
        for key, _, _ in group["items"]
    }
    rejected = {
        (r["char"], r["stroke"], r["sha256"]): r.get("observation", "")
        for filename in ("horizontal-reviews.json", "stroke-reviews.json")
        for r in read(Path("data/geometry-steps") / filename)
        if r.get("approved") is False
    }
    veto = vetoes()
    for char, row in read(snapshot / "results.json").items():
        folder = Path(row["folder"])
        src = folder / "glyphs" / f"{char}.json"
        if row["state"] == "切分待复核" and not src.exists():
            yield {"char": char, "state": row["state"]}
            continue
        raw = src.read_bytes()
        qa = read(folder / "detail" / f"{char}-qa.json")
        sha = digest(raw)
        if sha != qa["verdict"]["glyph_sha256"] or (
            row["state"] == "通过" and qa["verdict"]["verdict"] != "machine_pass"
        ):
            raise ValueError(f"成稿与验收版本不符 {char}")
        data = json.loads(raw)
        checks = sorted(qa["shape_checks"], key=lambda a: a["stroke"])
        if [a["stroke"] for a in checks] != list(range(1, len(data["strokes"]) + 1)):
            raise ValueError(f"笔号不匹配 {char}")
        strokes = []
        observations = {}
        for i, a in enumerate(checks, 1):
            f = a["features"]
            if a["name"] == "横" and row["state"] == "通过":
                f = labels[f"{char}-{i}"]
            if len(f) != 5:
                raise ValueError(f"五维缺失 {char}-{i}")
            if note := rejected.get((char, i, sha)):
                observations[i] = note
            strokes.append(
                [a["name"], f, sha in veto.get(char, {}) or (char, i, sha) in rejected]
            )
        yield {
            "char": char,
            "state": row["state"],
            "strokes": strokes,
            "observations": observations,
            "paths": data["strokes"],
            "medians": data["medians"],
        }


def extract(doc):
    if "paths" not in doc:
        return doc
    char = doc["char"]
    file = FONT / f"{ord(char):x}.json"
    meta = read(file if file.exists() else Path("data/font-inputs") / file.name)
    if meta["char"] != char:
        raise ValueError(char)
    native = Native(meta["path"], meta["font_sha256"], REGISTRY)
    ink = doc["paths"]
    neighbors = Neighbors(ink)
    polygons = [(p.bounds, p) for p in map(shape, map(parse, ink))]
    doc["raw"] = meta["path"]
    records = []
    for i, ((name, f, rejected), path, median) in enumerate(
        zip(doc["strokes"], ink, doc["medians"], strict=True), 1
    ):
        bugs = REGISTRY.match(meta, path)
        rec = {
            "name": name,
            "five": f,
            "rejected": rejected,
            "bugs": [[b["id"], b["points"]] for b in bugs],
        }
        if note := doc.get("observations", {}).get(i):
            rec["review"] = note
        try:
            original = decompose(name, path, median, native)
            edges = (
                decompose(name, inspection_path(path, bugs), median, native)
                if bugs
                else original
            )
            edges = crossings(polygons[i - 1][1], edges, i, polygons)
            for issue in bugs:
                start, _, end = (complex(*pt) for pt in issue["points"])
                for edge in edges:
                    for j, s in enumerate(edge):
                        if abs(s.a - start) < 0.0001 and abs(s.b - end) < 0.0001:
                            edge[j] = s._replace(source="B")
            rec["start"] = point(edges[0][0].a)
            rec["edges"] = [inspect(e, neighbors, i) for e in edges]
            rec["overlap"] = contact_intrusions(
                original, ink, i, horizontal=name == "横"
            )
        except ValueError as exc:
            rec["edges"] = []
            rec["error"] = str(exc)
        records.append(rec)
    names = [r["name"] for r in records]
    if "竖" in names:
        for hit in stem_risks(names, [p for _, p in polygons], shape(parse(doc["raw"]))):
            r = records[hit["strokes"][0] - 1]
            r["crossEdge"] = hit
            start = r.get("start")
            for edge in r["edges"]:
                for cmd in edge["path"]:
                    end = cmd[1:3]
                    if cmd[0] == str(hit["neighbor"]) and hit["point"] in (start, end):
                        edge["crossEdge"] = hit
                    start = end
    doc["strokes"] = records
    return doc


REGISTRY = FontBugs()
