"""Check all versioned donor links and publish completed production rounds."""

from pathlib import Path
import argparse, json, shutil, sys
import base64
from collections import Counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.rejected_layout import fingerprint, verified_repair, conflicts, geometry
from engine.admission import read, digest, audit_pass
from engine.quad_audit import references, comparison_masks, cv
from bench.compare import mask, measure
from bench.gsc_output import affected


def put(file, obj):
    tmp = file.with_suffix(".pending")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(file)


def stats(rows):
    c = Counter(r["state"] for r in rows)
    return dict(
        count=len(rows),
        ok=c["ok"],
        warn=c["warn"],
        bad=c["bad"],
        failed=c["failed"],
        admitted=sum(r["admitted"] for r in rows),
        reused=sum(bool(r["parents"]) for r in rows),
        veto=sum(bool(r.get("veto")) for r in rows),
        compared=sum("strict" in r for r in rows),
        strict=sum(r.get("strict", False) for r in rows),
        missed=sum(r.get("strict") is False and r["state"] == "ok" for r in rows),
    )


def publish(base):
    out = Path("data/candidates") / base.name
    out.mkdir(parents=True, exist_ok=True)
    for name in ("glyphs", "sheets"):
        (out / name).mkdir(exist_ok=True)
    plan = read(base / "plan.json")
    assert plan["admission"] in ("production-quad-v1", "production-quad-v2")
    veto = read(base / "quad-veto.json")
    held = set(plan.get("donor_holds", []))
    rules = {}
    if "rejection_policy" in plan:
        rules = read(base / "rejections.json")
        assert fingerprint(rules) == plan["rejection_policy"]
    seeds = plan["seeds"]
    assert held.intersection(seeds) == set(plan.get("repaired_seeds", []))
    assert not any(h in veto.get(k, {}) for k, h in seeds.items())
    pool = read(base / "pool.json")
    line = read(base / "lineage.json")
    assert not set(seeds) & set(pool)
    chars = plan["chars"]
    width = plan["width"]
    assert "".join(line) == chars[: len(line)]
    rows = []
    used = Counter()
    parts = {}
    for n, start in enumerate(range(0, len(line), width), 1):
        batch = chars[start : start + width]
        assert read(base / f"round{n:02}/done.json")["batch"] == batch
        snap = read(base / f"pool{n:02}.json")
        assert snap == {k: r for k, r in pool.items() if r["round"] < n}
        cache = base / f"round{n:02}/published.json"
        if cache.exists() and all((out / f"sheets/{k}.js").exists() for k in batch):
            cached = read(cache)
        else:
            cached = {}
            kai, fonts = references(batch)
        group = []
        for k in batch:
            info = line[k]
            assert info["round"] == n
            row = dict(char=k, **info, admitted=k in pool, seed=k in seeds)
            if info.get("failed"):
                assert k not in pool
                group.append(dict(row, state="failed"))
                continue
            f = base / f"glyphs/{k}.json"
            h = digest(f.read_bytes())
            g = read(f)
            q = read(base / f"detail/{k}-qa.json")
            d = read(base / f"detail/{k}.json")
            # A frozen run keeps its original decisions when a later review arrives.
            v = q["verdict"]
            if (veto.get(k, {}).get(h) == "human" or h in rules.get(k, {})
                    or conflicts(rules.get(k), geometry(g["strokes"]) if k in rules else [])):
                v = dict(
                    v,
                    blocking=[*v["blocking"], "人工确认此版有误"],
                    verdict="needs_review",
                )
            quad = q["quad_checks"]
            assert h == v["glyph_sha256"] == info["sha256"] and g["char"] == k
            assert len(g["medians"]) == len(g["strokes"]) == len(d["names"])
            assert all(s.get("donor") != k for s in q.get("shape_checks", []))
            state = (
                "bad"
                if v["blocking"]
                else "ok"
                if v["verdict"] == "machine_pass"
                else "warn"
            )
            candidate = (
                state == "ok" and not quad["issues"] and not q["ownership_checks"]
            )
            eligible = k not in held or verified_repair(rules.get(k), g, info)
            if k in held and k in pool:
                assert pool[k].get("repair") == info.get("repair")
            assert (k in pool) == (
                candidate and k not in seeds and eligible and h not in veto.get(k, {})
            ), k
            if k in pool:
                assert audit_pass(pool[k]) and pool[k]["sha256"] == h
            parents = set()
            parts[k] = []
            matches = []
            for m in d["matches"]:
                c = m["char"]
                assert k != c
                if c != "骨架":
                    a = m["approval"]
                    if c in snap:
                        assert a == dict(via="recursive-quad", sha256=snap[c]["sha256"])
                        parts[k].append(
                            dict(char=c, start=m["source"], slots=m["slots"])
                        )
                        parents.add(c)
                        used[c] += 1
                    else:
                        assert a["sha256"] == seeds[c] and a["via"] in (
                            "human",
                            "quad",
                        )
                matches.append([c, m["source"], m["slots"]])
            assert sorted(parents) == info["parents"]
            assert info["depth"] == 1 + max(
                (snap[c]["depth"] for c in parents), default=0
            )
            row.update(
                state=state,
                axes=sorted(set(i["axis"] for i in quad["issues"])),
                suspect=v["suspect_strokes"],
                reasons=v["reasons"],
                strokes=len(g["strokes"]),
            )
            dest = out / f"glyphs/{k}.json"
            if k in cached:
                assert digest(dest.read_bytes()) == h == cached[k]["sha256"]
                assert row == {key: cached[k][key] for key in row}
                group.append(cached[k])
                continue
            shutil.copyfile(f, dest)
            ref = Path("data/reviewed") / f"{k}.json"
            review = Path(f"data/reviews/{ord(k):x}.json")
            if ref.exists() and review.exists() and read(review).get("confirmed"):
                truth = read(ref)
                score = measure(g, truth, [mask(s) for s in truth["strokes"]])
                row.update(
                    strict=score["strict"],
                    bad_slots=[
                        i
                        for i, (a, b) in enumerate(
                            zip(score["iou"], score["direction"]), 1
                        )
                        if a < 0.90 or not b
                    ],
                )
            masks = (
                comparison_masks(g["medians"], fonts[k])
                if k in fonts and quad["measurements"].get("shape")
                else None
            )
            imgs = [
                base64.b64encode(cv.imencode(".png", 255 * (1 - x))[1]).decode()
                for x in masks or []
            ]
            sheet = dict(
                g=g,
                names=d["names"],
                matches=matches,
                kai=kai.get(k, []),
                imgs=imgs,
                checks=v["stroke_checks"],
                blocks=v["blocking"],
                shape=quad["measurements"].get("shape"),
            )
            (out / f"sheets/{k}.js").write_text(
                "receive("
                + json.dumps(sheet, ensure_ascii=False, separators=(",", ":"))
                + ")"
            )
            group.append(row)
        put(cache, {r["char"]: r for r in group})
        rows.extend(group)
    assert set(pool) == {r["char"] for r in rows if r["admitted"]}
    # Follow only slots actually transferred from the earlier production round.
    trace = affected([dict(r, parts=parts.get(r["char"], [])) for r in rows])
    by_char = {r["char"]: r for r in rows}
    for event in trace:
        by_char[event["target"]].setdefault("exposure", []).append(event)
    put(out / "exposure.json", trace)
    for r in rows:
        r["uses"] = used[r["char"]]
    rounds = [stats(rows[i : i + width]) for i in range(0, len(rows), width)]
    summary = dict(
        **stats(rows),
        seeds=len(seeds),
        pool=len(seeds) + len(pool),
        donors=len(used),
        exposed=sum("exposure" in r for r in rows),
        depth=max(r.get("depth", 0) for r in rows),
        strokes=sum(r.get("strokes", 0) for r in rows),
        rounds=rounds,
    )
    if len(rows) == len(chars) and (base / "summary.json").exists():
        s = read(base / "summary.json")
        assert (
            all(summary[k] == v for k, v in s["counts"].items())
            and len(s["failed"]) == summary["failed"]
        )
        shutil.copyfile(base / "graphics.txt", out / "graphics.txt")
    report = dict(summary=summary, rows=rows)
    put(out / "evaluation.json", report)
    for name in ("pool.json", "lineage.json", "plan.json", "quad-veto.json"):
        shutil.copyfile(base / name, out / name)
    if "rejection_policy" in plan:
        shutil.copyfile(base / "rejections.json", out / "rejections.json")
    tmp = out / "index.pending"
    tmp.write_text(
        Path("bench/quad_production.html")
        .read_text()
        .replace(
            "RUN_DATA", json.dumps(report, ensure_ascii=False, separators=(",", ":"))
        )
    )
    tmp.replace(out / "index.html")
    print(out, summary, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("base", type=Path)
    publish(p.parse_args().base)
