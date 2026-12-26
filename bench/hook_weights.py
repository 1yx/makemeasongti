"""Offline sensitivity analysis of hook reference weighting. Never feeds acceptance."""

import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon

from bench.hook_trials import BASE, NAME, bar, normalize, segment
from engine.outline_gate import OutlineGate
from engine.outlines import parse, shape


def bounded(cost, cap):
    """Retain relative likelihoods below the cap, renormalizing in log space."""
    cost = np.asarray(cost, float)
    if not np.isfinite(cost).all() or not 0 < cap <= 1 or cap * len(cost) < 1:
        raise ValueError("Invalid distances or infeasible upper bound")
    w = np.zeros_like(cost)
    active = np.ones(len(cost), bool)
    while active.any():
        d = cost[active]
        a = np.exp(-0.5 * (d - d.min()))
        a *= (1 - w.sum()) / a.sum()
        if max(a) <= cap + 1e-12:
            w[active] = a
            break
        take = np.flatnonzero(active)[a > cap]
        w[take] = cap
        active[take] = False
    return w


def entry(k, i, p, ratio, flat):
    return (k, i, segment(p, flat), ratio, bar(p))


def fit(pool, ratio, y, cap):
    ranked = []
    for ref in pool:
        _k, _i, _, r, h = ref
        if y is not None and h is None:
            continue
        cost = (np.log(r / ratio) / 0.2) ** 2
        if y is not None:
            cost += ((h - y) / 0.02) ** 2
        ranked.append((cost, ref))
    chosen = {}
    for d, ref in sorted(ranked, key=lambda row: row[0]):
        chosen.setdefault(ref[0], (d, ref))
    if len(chosen) < 5:
        raise ValueError("Not enough distinct donors")
    distances, refs = zip(*list(chosen.values())[:5])
    w = bounded(distances, cap)
    q = Polygon(np.average([ref[2] for ref in refs], axis=0, weights=w))
    if not q.is_valid:
        raise ValueError("Invalid weighted model")
    return q, {
        "w": w.tolist(),
        "refs": [k + str(i) for k, i, *_ in refs],
        "cost": list(distances),
    }


def experiment(data, previous):
    gate = OutlineGate(BASE / "round09/outline-bank.npz", "")
    bank = defaultdict(list)
    extra = defaultdict(list)
    manual = defaultdict(list)
    for j, (k, n, v, i) in enumerate(gate.labels):
        if n != NAME:
            continue
        src = gate.originals.get(str(j))
        p, r = (
            normalize(shape(parse(src[0])))
            if src
            else (gate.records[j][0], gate.ratios[j])
        )
        try:
            bank[tuple(v)].append(entry(k, i, p, r, v[1] == "无"))
        except (ValueError, IndexError):
            continue
    for t in data:
        if t.get("n") != NAME or not t["v"]:
            continue
        if t["group"] == "human":
            store = manual
        elif (
            t["group"] == "round"
            and t["state"] == "通过"
            and not t["reason"]
            and not t["alerts"]
            and not t["neighbors"]
        ):
            store = extra
        else:
            continue
        try:
            p, r = normalize(shape(parse(t["path"])))
            store[tuple(t["v"])].append(entry(t["k"], t["i"], p, r, t["v"][1] == "无"))
        except (ValueError, IndexError):
            continue
    for t in data:
        key = t["group"], t["k"], t["i"]
        if key not in previous:
            continue
        old = previous[key]
        v = tuple(t["v"])
        p, r = normalize(shape(parse(t["path"])))
        goal = Polygon(p)
        base = [a for a in bank[v] if a[0] != t["k"]]
        excluded = {t["k"]} | {a[0] for a in base}
        human = base + [a for a in manual[v] if a[0] not in excluded]
        expanded = base + [a for a in extra[v] if a[0] not in excluded]
        extended = human + [
            a for a in extra[v] if a[0] not in {j[0] for j in human} and a[0] != t["k"]
        ]
        models = {}
        for label, pool, cap in [
            ("prior", base, 1),
            ("80", base, 0.8),
            ("70", base, 0.7),
            ("60", base, 0.6),
            ("50", base, 0.5),
            ("human", human, 1),
            ("round", expanded, 1),
            ("expanded", extended, 1),
            ("expanded70", extended, 0.7),
            ("expanded60", extended, 0.6),
        ]:
            q, m = fit(pool, r, old["bar"], cap)
            m["score"] = round(100 * (goal & q).area / (goal | q).area, 3)
            m["path"] = " ".join(
                "{:.2f},{:.2f}".format(*tuple(pt)) for pt in q.exterior.coords
            )
            models[label] = m
        if abs(models["prior"]["score"] - old["scores"][-1]) > 0.002:
            raise ValueError((key, models["prior"]["score"], old["scores"]))
        models["adaptive"] = (
            models["expanded"] if max(models["prior"]["w"]) > 0.9 else models["prior"]
        )
        yield {
            "group": key[0],
            "k": key[1],
            "i": key[2],
            "target": " ".join("{:.2f},{:.2f}".format(*tuple(pt)) for pt in p),
            "models": models,
            "state": t["state"],
        }


def summary(rows):
    for group in ["round", "human", "history"]:
        sample = [t for t in rows if t["group"] == group]
        for subset in [
            sample,
            [t for t in sample if max(t["models"]["prior"]["w"]) > 0.9],
        ]:
            if not subset:
                continue
            print(
                group,
                len(subset),
                Counter(t["models"]["prior"]["refs"][0] for t in subset).most_common(3),
            )
            for label in subset[0]["models"]:
                cases = [t["models"][label] for t in subset]
                scores = np.array([m["score"] for m in cases])
                delta = np.round(
                    scores - [t["models"]["prior"]["score"] for t in subset], 3
                )
                print(
                    label,
                    round(scores.mean(), 2),
                    sum(delta > 0),
                    sum(delta < 0),
                    round(delta.min(), 2),
                    sum(max(m["w"]) > 0.9 for m in cases),
                )


if __name__ == "__main__":
    folder = Path("build/compound")
    data = json.loads((folder / "trial.json").read_text())
    previous = {(t["group"], t["k"], t["i"]): t for t in data if "scores" in t}
    if not all("path" in t for t in previous.values()):
        raise ValueError("Rebuild inputs with python -m bench.hook_trials")
    cases = list(experiment(data, previous))
    summary(cases)
    (folder / "weights.json").write_text(json.dumps(cases, ensure_ascii=False))
    site = Path("build/stem10")
    site.mkdir(exist_ok=True)
    (site / "weights.html").write_text(Path(__file__).with_suffix(".html").read_text())
    (site / "weights.js").write_text(
        "const cases=" + json.dumps(cases, ensure_ascii=False, separators=(",", ":"))
    )
