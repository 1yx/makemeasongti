"""Run paired Pi checks on real output and disposable, deliberately broken copies."""

from pathlib import Path
import sys
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pi_review as pi

CASES = {"距": 7, "冲": 2, "逊": 3, "打": 3, "次": 2, "地": 3, "汉": 3}


def damage(g, stroke, mode):
    i = stroke - 1
    line = g["medians"][i]
    if mode == "reverse":
        line.reverse()
    elif mode == "foreign":
        # Jump to a real endpoint outside the target region, keeping the start intact.
        candidates = [
            p
            for j, m in enumerate(g["medians"])
            if j != i
            for p in (m[0], m[-1])
            if p[0] > line[0][0] and p[1] > line[0][1]
        ]
        line.append(
            max(
                candidates, key=lambda p: sum((v - w) ** 2 for v, w in zip(p, line[-1]))
            )
        )
    else:
        raise ValueError(mode)


def run(base):
    chars = "".join(CASES)
    for k, stroke in CASES.items():
        d = pi.read(base / "detail" / f"{k}.json")
        assert any(t["stroke"] == stroke for t in d["ti_strategies"]), k
    # Only unmodified candidates go through the normal review cache.
    clean = pi.review(base, chars, pi.MODEL, 1, 4, True, evaluate_all=True)
    refs = pi.references(chars)
    report = {"normal": clean}
    for mode in ("reverse", "foreign"):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            for k, stroke in CASES.items():
                g = pi.read(base / "glyphs" / f"{k}.json")
                damage(g, stroke, mode)
                pi.write(p / "glyphs" / f"{k}.json", g)
                pi.write(
                    p / "detail" / f"{k}.json", pi.read(base / "detail" / f"{k}.json")
                )
                pi.write(p / f"{k}-楷.json", refs[k])
            for renderer in (pi.RENDER, pi.REF_RENDER):
                subprocess.run(
                    ["node", str(renderer), str(p), str(p), chars], check=True
                )

            def test(k):
                hint = pi.review_hint(p, k)
                for attempt in range(3):
                    try:
                        data, evidence = pi.invoke(p, k, pi.MODEL, refs, hints=hint)
                        verdict = pi.validate(
                            data[k], len(pi.read(p / "detail" / f"{k}.json")["names"])
                        )
                        print(mode, k, verdict["verdicts"][CASES[k] - 1], flush=True)
                        return k, dict(**verdict, evidence=evidence, hint=hint)
                    except ValueError:
                        if attempt == 2:
                            raise

            with ThreadPoolExecutor(4) as pool:
                report[mode] = dict(pool.map(test, chars))
            pi.write(base / "ti-pi-checks.json", report)
    for mode, results in report.items():
        print(mode, {k: r["verdicts"][CASES[k] - 1] for k, r in results.items()})
    check_report(report)


def check_report(report):
    for mode, expected in (
        ("normal", "ok"),
        ("reverse", "wrong"),
        ("foreign", "wrong"),
    ):
        for k, stroke in CASES.items():
            result = report[mode].get(k)
            if not result or result["verdicts"][stroke - 1] != expected:
                raise RuntimeError(
                    f"Pi regression {mode} {k} {stroke}, expected {expected}"
                )


if __name__ == "__main__":
    run(Path(sys.argv[1]))
