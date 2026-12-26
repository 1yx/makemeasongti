"""Publish a traceable cross-font comparison, never a release verdict."""
from collections import Counter
from pathlib import Path

from order_silhouettes import angle
from order_witness import BOOK, INPUT, LEDGER, OUT, batches, digest, packet, read, save


def indexed(pens, i):
    return pens[i-1] if i and i <= len(pens) else None


def endpoints(pens, i):
    pen = indexed(pens, i)
    return [pen[0], pen[-1]] if pen else None


def event(raw, info, issue):
    main = raw["ref"]
    song = raw["document"]["medians"]
    external = raw["examples"][main]["medians"]
    observed = info["external"][main]
    links = observed["song"]
    j = issue["cited"]
    if not issue["strokes"]:
        return dict(axis=issue["axis"], song_count=len(song), ref_count=len(external),
                    song_unpaired=links["source_unmatched"], ref_unpaired=links["target_unmatched"])
    evidence = []
    for i in issue["strokes"]:
        primary = info["models"]["song"]["strokes"][i-1]
        cited = indexed(observed["strokes"], j)
        lookup = links["links"][i-1]
        peer = lookup["j"]
        source = dict(song_stroke=i, ref_stroke=j,
                      song_path=endpoints(song, i), ref_path=endpoints(external, j),
                      gf_code=raw["gf"][i-1] if raw["gf"] else None,
                      author_code=raw["author"][i-1] if raw["author"] else None,
                      annex_code=indexed(raw["annex"]["code"], i) if raw["annex"] else None,
                      cited_axis_cos=angle(primary, cited) if cited else None,
                      cited_overlap=indexed(links["matrix"][i-1], j),
                      nearest_shape=lookup,
                      nearest_path=endpoints(external, peer))
        if raw["red"]:
            gf = raw["red"]
            source.update(red_origin=gf["origins"][i-1], red_mark=gf["marks"][i-1],
                          song_to_red=info["comparisons"]["song_red"]["links"][i-1],
                          ref_to_red=indexed(observed["red"]["links"], j))
        for typ in ("raw", "mapped"):
            role = "song_" + typ
            if role in info["comparisons"]:
                row = info["comparisons"][role]["links"][i-1]
                source[typ] = row
                source[typ + "_axis"] = info["models"][typ]["strokes"][row["j"]-1]
        evidence.append(source)
    return dict(axis=issue["axis"], pairs=evidence)


def describe(k, n, note):
    frozen = packet(INPUT,k)
    raw = read(frozen)
    geom = packet(OUT/"evidence", k)
    info = read(geom)
    if digest(frozen) != info["input_sha256"] or raw["source_sha256"] != info["source_sha256"]:
        raise ValueError("原稿更新后需重新测量 "+k)
    if note["source_sha256"] != raw["source_sha256"]:
        raise ValueError("笔位观察的稿件版本已变 "+k)
    src = Path(raw["source"])
    if digest(src) != raw["source_sha256"]:
        raise ValueError("上游稿件文档已变 "+k)
    candidate = packet(OUT/"glyphs", k)
    changed = candidate.exists()
    modified = []
    if changed:
        new = read(candidate)
        old = raw["document"]
        if new["char"] != old["char"] or any(len(new[x]) != raw["count"] for x in ("strokes", "medians")):
            raise ValueError("修订字形与来源不符 "+k)
        modified = [i+1 for i in range(raw["count"]) if any(
            new[j][i] != old[j][i] for j in ("strokes","medians"))]
        if not modified or note.get("draft_sha256") != digest(candidate):
            raise ValueError("缺修订稿版本证据 "+k)
    pivot = info["external"][raw["ref"]]["song"]
    fact = [event(raw, info, item) for item in raw["alerts"]]
    ids = sorted({i for issue in raw["alerts"] for i in issue["strokes"]})
    gf_page = raw["red"]["page"] if raw["red"] else None
    c = info["comparisons"]
    mismatched = {}
    for mode in ("song_red", "song_mapped"):
        if mode in c:
            mismatched[mode] = [[r["i"], r["j"], r["overlap"]] for r in c[mode]["links"]
                                if r["i"] != r["j"] and r["i"] == r["back"]]
    return dict(batch=n, group=["方向", "同数异序", "笔数差异"][raw["group"]],
                status="修订候选" if changed else "保留对照", kind=note["kind"],
                source=raw["source"], source_sha256=raw["source_sha256"],
                draft_sha256=digest(candidate) if changed else raw["source_sha256"],
                changed=changed, changed_strokes=modified, basis=note["basis"], uncertainty=note.get("uncertainty"),
                strokes=ids, count=raw["count"], ref_count=raw["ref_count"], reference=raw["ref"],
                reference_sha256=raw["ref_sha256"], other_examples=[v for v in raw["examples"] if v != raw["ref"]],
                official=raw["gf"], page=gf_page, author=raw["author"], annex=raw["annex"],
                glyphwiki_key=raw["kage"]["key"] if raw["kage"] else None, mapped_by=raw["mapped_by"],
                discrepancies=mismatched, unmatched=[pivot["source_unmatched"], pivot["target_unmatched"]],
                witness_sha256=raw["witness_sha256"], witness_source=raw["witness_source"],
                raw=str(frozen), input_sha256=digest(frozen), evidence=str(geom),
                evidence_sha256=digest(geom), observations=fact)


def publish(through):
    notes = read(OUT/"notes.json")
    groups = batches()[:through]
    rows = {k: describe(k, n, notes[k]) for n, group in enumerate(groups,1) for k in group}
    regions = read(OUT/"regions.json") if (OUT/"regions.json").exists() else {}
    for k,v in rows.items():
        if k not in regions:
            if regions and v["count"] != v["ref_count"]:
                raise ValueError("缺少笔段观察 "+k)
            continue
        if regions[k]["input_sha256"] != v["input_sha256"]:
            raise ValueError("笔段观察与原稿不一致 "+k)
        v["count_regions"] = regions[k]["regions"]
        for obs in v["observations"]:
            if "song_count" in obs:
                obs["spans"] = [[s["song"]["strokes"],s["reference"]["strokes"]]
                                for s in v["count_regions"]]
    if len(rows) != len("".join(groups)) or LEDGER.exists() and not set(read(LEDGER)).issubset(rows):
        raise ValueError("重复字或写入进度倒退")
    save(LEDGER, rows)
    summary = dict(documents=len(rows), revised=sum(v["changed"] for v in rows.values()),
                   strokes=sum(v["count"] for v in rows.values()), groups=Counter(v["group"] for v in rows.values()),
                   official=sum(bool(v["official"]) for v in rows.values()),
                   regions=sum(len(v.get("count_regions", [])) for v in rows.values()),
                   additional=sum(bool(v["other_examples"]) for v in rows.values()),
                   issues=Counter(a["axis"] if a.get("pairs") else "count" for v in rows.values() for a in v["observations"]),
                   kinds=Counter(v["kind"] for v in rows.values()), uncertain=[k for k,v in rows.items() if v["uncertainty"]],
                   records_sha256=digest(LEDGER))
    save(OUT/"summary.json",summary)
    print({k:v for k,v in summary.items() if k not in ("uncertain","kinds")})
