"""Compare first-round candidates against the frozen Pi run and confirmed shapes."""

import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

from compare import mask, measure, read

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generate import effective_verdict
from pi_review import binding, references, validate, write


def publish_queue():
    root = Path("data/candidates/gsc1_recut")
    current = Path("build/gsc1_overlap")
    queue = read("data/candidates/gsc1_overlap/evaluation.json")["rows"]
    original_warnings = {r["char"] for r in queue if r["state"] == "warn"}
    for name in ("gsc1_spur", "gsc1_topology"):
        if (Path("data/candidates") / name / "evaluation.json").exists() and (
            Path("build") / name / "summary.json"
        ).exists():
            current = Path("build") / name
    original = Path("build/gsc1/round01")
    latest = read(Path("data/candidates") / current.name / "evaluation.json")["rows"]
    baseline = {x["char"]: x for x in read("reports/gsc1-round01-pi.json")["rows"]}
    cards = []
    for item in latest:
        k = item["char"]
        old = baseline[k]
        before = read(original / f"glyphs/{k}.json")
        after = read(current / f"glyphs/{k}.json")
        changed = before != after
        if (
            k not in original_warnings
            and not changed
            and item["state"] == "ok"
            and item["pi"] == old["verdict"] == "pass"
        ):
            continue
        qa = read(current / f"detail/{k}-qa.json")
        cards.append(
            dict(
                item,
                previous=old["state"],
                previous_pi=old["verdict"],
                changed=changed,
                before=before,
                after=after,
                oldIssues=old["issues"],
                names=old["names"],
                checks=qa["verdict"]["stroke_checks"],
                queued=k in original_warnings,
            )
        )
    html = (
        Path("bench/recut.html")
        .read_text()
        .replace(
            "CARDS_JSON", json.dumps(cards, ensure_ascii=False).replace("<", "\u003c")
        )
    )
    html = html.replace('data-focus=""', 'data-focus="" data-queue="warn"').replace(
        "<h1>首轮 500 字 · 切分对照</h1>",
        '<h1>首轮 500 字 · 机器复看</h1><a href="history.html">历史对照</a>　<a href="../gsc1_overlap/index.html">交叉区示例</a>',
    )
    (root / "index.html").write_text(html)


def compare(base, caches, baseline=None, focus="", all_cards=False):
    old = Path("build/gsc1/round01")
    rows = read("reports/gsc1-round01-pi.json")["rows"]
    if baseline:
        old = baseline
        rows = [
            dict(
                char=r["char"],
                state=r["state"],
                score=r["score"],
                verdict=r["pi"],
                issues=r["issues"],
            )
            for r in read(Path("data/candidates") / old.name / "evaluation.json")[
                "rows"
            ]
        ]
    production = (
        base.name == "gsc1_production"
        and baseline is not None
        and baseline.name == "gsc1_components"
        and all_cards
    )
    chars = "".join(x["char"] for x in rows)
    assert chars == read(base / "summary.json")["targets"]
    refs = references(chars)
    details, cards = [], []
    for row in rows:
        k = row["char"]
        file = f"glyphs/{k}.json"
        before, after = read(old / file), read(base / file)
        changed = before != after
        d = read(base / f"detail/{k}.json")
        qa = read(base / f"detail/{k}-qa.json")
        q = effective_verdict(k, qa)
        state = (
            "bad"
            if q["blocking"]
            else "ok"
            if q["verdict"] == "machine_pass"
            else "warn"
        )
        score = None
        if row["score"]:
            truth = read(f"data/reviewed/{k}.json")
            score = measure(after, truth, [mask(s) for s in truth["strokes"]])
        verdict, issues = None, {}
        for source in [base, *caches, old]:
            root = source / "pi-kaishu"
            record = root / f"{k}.json"
            if not record.exists():
                continue
            ai = read(record)
            if (
                binding(base, k, ai["binding"]["model"], refs, evaluate_all=True)
                != ai["binding"]
            ):
                continue
            for prefix, suffix in [("", ""), ("reference_", "-楷")]:
                image = root / "images" / f"{k}{suffix}.png"
                assert ai[prefix + "read"] == dict(
                    tool="read", file=image.name, image_received=True
                )
                assert (
                    ai[prefix + "image"]
                    == hashlib.sha256(image.read_bytes()).hexdigest()
                )
            result = validate(ai, len(d["names"]))
            verdict, issues = result["verdict"], result["issues"]
            break
        item = dict(
            char=k,
            changed=changed,
            previous=row["state"],
            state=state,
            reasons=q["reasons"],
            suspect=q["suspect_strokes"],
            previous_pi=row["verdict"],
            pi=verdict,
            issues=issues,
            previous_strict=row["score"] and row["score"]["strict"],
            score=score,
            alignment=d["matches"][0].get("alignment"),
            donors=[
                dict(char=m["char"], source=m.get("source"), slots=m["slots"])
                for m in d["matches"]
            ],
            repairs=[c["rule"] for c in d["changes"] if c["kind"] == "ownership"],
        )
        if production:
            prior = read(old / f"detail/{k}.json")
            item["previous_donors"] = [
                dict(char=m["char"], source=m.get("source"), slots=m["slots"])
                for m in prior["matches"]
            ]
            item["bridges_changed"] = prior["bridges"] != d["bridges"]
        if "shape_checks" in qa:
            item["shape_checks"] = qa["shape_checks"]
            item["retry"] = d["matches"][0].get("shape_retry")
        details.append(item)
        if (
            all_cards
            or k in focus
            or changed
            or state != "ok"
            or verdict != "pass"
            or row["verdict"] != "pass"
        ):
            cards.append(
                dict(
                    **item,
                    before=before,
                    after=after,
                    names=d["names"],
                    oldIssues=row["issues"],
                )
            )

    def keys(condition):
        return "".join(r["char"] for r in details if condition(r))

    summary = dict(
        machine=Counter(x["state"] for x in details),
        changed=keys(lambda r: r["changed"]),
        fixed=keys(lambda r: r["previous_strict"] is False and r["score"]["strict"]),
        regressed=keys(lambda r: r["previous_strict"] and not r["score"]["strict"]),
        remaining=keys(lambda r: r["score"] and not r["score"]["strict"]),
        demoted=keys(lambda r: r["previous"] == "ok" and r["state"] != "ok"),
        promoted=keys(lambda r: r["previous"] != "ok" and r["state"] == "ok"),
        blocked=keys(lambda r: r["state"] == "bad"),
        pending=keys(lambda r: r["pi"] is None),
        recheck=Counter(x["pi"] or "pending" for x in details if x["changed"]),
        ai=Counter(x["pi"] or "pending" for x in details),
        strict=sum(bool(x["score"] and x["score"]["strict"]) for x in details),
        confirmed=sum(bool(x["score"]) for x in details),
        flagged=keys(lambda r: r["pi"] in ("fail", "unsure") and r["changed"]),
        reasons=Counter(t for x in details for t in x["reasons"]),
    )
    print(json.dumps(summary, ensure_ascii=False))
    dest = Path("data/candidates") / base.name
    (dest / "glyphs").mkdir(parents=True, exist_ok=True)
    for x in cards:
        if production or x["changed"] or x["char"] in focus:
            f = f"glyphs/{x['char']}.json"
            (dest / f).write_bytes((base / f).read_bytes())
    write(dest / "evaluation.json", dict(summary=summary, rows=details))
    html = (
        Path("bench/recut.html")
        .read_text()
        .replace(
            "CARDS_JSON", json.dumps(cards, ensure_ascii=False).replace("<", "\\u003c")
        )
    )
    if production:
        both = sum(r["pi"] == "pass" and r["state"] == "ok" for r in details)
        heading = "首轮 500 字 · 生产模式对照"
        html = (
            html.replace("首轮 500 字 · 切分对照", heading)
            .replace('data-focus=""', 'data-focus="" data-production="true"')
            .replace("修改前", "隔离 3500 字")
            .replace("修改后", "仅排除自身")
            .replace(
                '<div id="filters">',
                f'<div style="color:#365b55">机器通过 {summary["machine"]["ok"]}　Pi 通过 {summary["ai"]["pass"]}　共同通过 {both}　确认稿达标 {summary["strict"]}/{summary["confirmed"]}　<a href="../gsc1_components/index.html">查看上轮对照</a></div><div id="filters">',
            )
        )
        if not summary["pending"]:
            previous_page = dest.parent / "gsc1_topology"
            if previous_page.exists():
                (previous_page / "index.html").write_text(html)
    if focus:
        assert all(k in chars for k in focus)
        html = html.replace('data-focus=""', f'data-focus="{focus}"')
    if (
        base.name in ("gsc1_recut", "gsc1_shape")
        and (dest.parent / "gsc1_overlap/index.html").exists()
    ):
        html = html.replace(
            "<h1>首轮 500 字 · 切分对照</h1>",
            '<h1>首轮 500 字 · 历史对照</h1><a href="../gsc1_overlap/index.html">查看新版交叉区切分 · 才、手、史、圾</a>',
        )
    if base.name == "gsc1_recut":
        (dest / "history.html").write_text(html)
    if (
        base.name != "gsc1_recut"
        or not Path("data/candidates/gsc1_overlap/evaluation.json").exists()
    ):
        (dest / "index.html").write_text(html)
    if (
        base.name in ("gsc1_recut", "gsc1_overlap", "gsc1_spur", "gsc1_topology")
        and Path("data/candidates/gsc1_recut/history.html").exists()
        and Path("data/candidates/gsc1_overlap/evaluation.json").exists()
    ):
        publish_queue()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("base", type=Path)
    parser.add_argument("caches", type=Path, nargs="*")
    parser.add_argument("--baseline", type=Path)
    parser.add_argument("--focus", default="")
    parser.add_argument(
        "--all-cards",
        action="store_true",
        help="Include unchanged passes in the searchable comparison",
    )
    args = parser.parse_args()
    compare(args.base, args.caches, args.baseline, args.focus, args.all_cards)
