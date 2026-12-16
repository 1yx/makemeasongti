"""Report the first thousand Tier 1 production results against the two frozen runs."""

import hashlib
import json
import shutil
import sys
from collections import Counter
from pathlib import Path

from compare import read, measure, mask

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generate import effective_verdict
from pi_review import write
from engine.admission import templates


def state(v):
    return (
        "bad" if v["blocking"] else "ok" if v["verdict"] == "machine_pass" else "warn"
    )


def metrics(rows):
    def keys(cond):
        return "".join(r["char"] for r in rows if cond(r))

    return dict(
        total=len(rows),
        machine=Counter(r["state"] for r in rows),
        ai=Counter(r["pi"] or "pending" for r in rows),
        both=sum(r["state"] == "ok" and r["pi"] == "pass" for r in rows),
        confirmed=sum(bool(r["score"]) for r in rows),
        strict=sum(bool(r["score"] and r["score"]["strict"]) for r in rows),
        discrepancies=keys(lambda r: r["score"] and not r["score"]["strict"]),
        blocked=keys(lambda r: r["state"] == "bad"),
        warned=keys(lambda r: r["state"] == "warn"),
        promoted=keys(lambda r: r["state"] == "ok" and r["previous"] != "ok"),
        demoted=keys(lambda r: r["previous"] == "ok" and r["state"] != "ok"),
        new_blocks=keys(lambda r: r["state"] == "bad" and r["previous"] != "bad"),
        pi_fail=keys(lambda r: r["pi"] == "fail"),
        pi_unsure=keys(lambda r: r["pi"] == "unsure"),
        missed=keys(lambda r: r["state"] == "ok" and r["pi"] == "fail"),
        changed=sum(r["changed"] for r in rows),
        edge_fixes=keys(lambda r: r["edge"] and r["edge"]["changed"]),
        reasons=Counter(x for r in rows for x in r["reasons"]),
        cross=Counter(r["state"] + "_" + (r["pi"] or "pending") for r in rows),
    )


def report():
    base = Path("build/gsc1_strict1000")
    plan = read(base / "plan.json")
    chars = plan["chars"]
    assert plan["policy"] == "self" and not plan["excluded"]
    assert (
        chars == read("build/gsc1/plan.json")["chars"][:1000]
        and len(set(chars)) == 1000
    )
    assert not read(base / "summary.json")["failed"]
    prior = {
        r["char"]: r
        for r in read("data/candidates/gsc1_production/evaluation.json")["rows"]
    }
    assert (
        "".join(prior) == chars[:500]
        and read("build/gsc1/round02/done.json")["batch"] == chars[500:]
    )
    refs = templates(Path("data"), "")
    ai = read(base / "pi-results.json") if (base / "pi-results.json").exists() else {}
    dest = Path("data/candidates") / base.name
    (dest / "glyphs").mkdir(parents=True, exist_ok=True)
    rows = []
    cards = []
    for pos, k in enumerate(chars, 1):
        group = 1 if pos <= 500 else 2
        old = Path("build/gsc1_production" if group == 1 else "build/gsc1")
        file = f"glyphs/{k}.json"
        g = read(base / file)
        prev = read(old / file)
        info = read(base / f"detail/{k}.json")
        details = read(old / f"detail/{k}.json")
        q = read(base / f"detail/{k}-qa.json")
        v = effective_verdict(k, q)
        sha = hashlib.sha256((base / file).read_bytes()).hexdigest()
        assert sha == q["verdict"]["glyph_sha256"] and g["char"] == k
        assert len(g["strokes"]) == len(info["names"]) == len(g["medians"])
        assert sorted(i for m in info["matches"] for i in m["slots"]) == list(
            range(1, len(info["names"]) + 1)
        )
        for m in info["matches"]:
            c = m["char"]
            if c == "骨架":
                continue
            assert c != k and m["approval"] == dict(
                sha256=refs[c][1], via=refs[c][2]
            ), (k, c)
        assert all(x.get("donor") != k for x in q["shape_checks"])
        score = None
        review = Path(f"data/reviews/{ord(k):x}.json")
        ref = Path("data/reviewed") / f"{k}.json"
        if review.exists() and read(review).get("confirmed") and ref.exists():
            truth = read(ref)
            score = measure(g, truth, [mask(s) for s in truth["strokes"]])
        original = prior.get(k, {})
        previous = original.get("state") or state(
            read(old / f"detail/{k}-qa.json")["verdict"]
        )

        def donors(d):
            return [
                dict(
                    char=m["char"],
                    source=m.get("source"),
                    slots=m["slots"],
                    approval=m.get("approval"),
                    unavailable=m["char"] != "骨架" and m["char"] not in refs,
                )
                for m in d["matches"]
            ]

        result = ai.get(k) or {}
        if result:
            assert result["glyph"] == sha, k
        row = dict(
            char=k,
            position=pos,
            group=group,
            state=state(v),
            previous=previous,
            pi=result.get("verdict"),
            pi_source=result.get("source"),
            previous_pi=original.get("pi"),
            issues=result.get("issues", {}),
            reasons=v["reasons"],
            suspect=v["suspect_strokes"],
            changed=g != prev,
            score=score,
            donors=donors(info),
            edge=info["matches"][0].get("edge_retry"),
            repairs=[c["rule"] for c in info["changes"] if c["kind"] == "ownership"],
            alignment=info["matches"][0].get("alignment"),
            sha256=sha,
        )
        rows.append(row)
        cards.append(
            dict(
                **row,
                before=prev,
                after=g,
                previous_donors=donors(details),
                oldIssues=original.get("issues", {}),
                checks=v.get("stroke_checks", []),
                shape_checks=q["shape_checks"],
                names=info["names"],
            )
        )
        shutil.copyfile(base / file, dest / file)
    summary = dict(
        all=metrics(rows), first=metrics(rows[:500]), second=metrics(rows[500:])
    )
    write(dest / "evaluation.json", dict(summary=summary, rows=rows))
    html = (
        Path("bench/recut.html")
        .read_text()
        .replace("首轮 500 字 · 切分对照", "GSC 一级字 · 前 1000 字")
        .replace('data-focus=""', 'data-focus="" data-production="true" data-cohorts')
    )
    html = html.replace(
        "CARDS_JSON",
        json.dumps(cards, ensure_ascii=False, separators=(",", ":")).replace(
            "<", "\\u003c"
        ),
    )
    (dest / "index.html").write_text(html)
    for name, r in summary.items():
        print(
            name,
            r["machine"],
            r["ai"],
            r["both"],
            r["strict"],
            r["confirmed"],
            r["blocked"],
            r["discrepancies"],
        )


if __name__ == "__main__":
    report()
