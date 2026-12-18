"""Fixed human regression cases. A machine pass never changes donor status."""
import json
import sys
import subprocess
from itertools import combinations
from pathlib import Path

from engine.outlines import parse, shape

CASES = json.loads(Path(__file__).with_name("rejected_cases.json").read_text())
LEFT_DOTS = {"髓": 4, "羹": 7}
# In 辛 the upper horizontal separates the falling tip and the upright.
SEATS = {k: (10, 11, 13) for k in "劈壁臂璧譬"}
SEATS.update(霹=(18, 19, 21), 氧=(6, 7, 10))


def possible_contacts(run):
    """Removing a shared cell leaves both strokes connected. Flag for review only."""
    parts = [shape(parse(path)).buffer(0) for path in run["paths"]]
    for (i, a), (j, b) in combinations(enumerate(parts, 1), 2):
        if not a.intersects(b):
            continue
        cell = a.intersection(b)
        if cell.area <= .01:
            continue
        if all(x.difference(y).geom_type == "Polygon" for x,y in ((a,b),(b,a))):
            yield [i, j, round(cell.area, 3), cell.bounds]


def assertions(k, run):
    checks = run["checks"]
    if len(checks) != len(run["paths"]) or any(i < 1 or i > len(checks) for i in CASES[k]):
        raise ValueError(f"{k} 笔号与轮廓不一致")
    failures = []
    if k in LEFT_DOTS:
        i = LEFT_DOTS[k]
        if (checks[i-1]["group"] or "").split(" · ")[0] != "左点":
            failures.append(f"第{i}笔应为左点")
    contacts = []
    if k in SEATS:
        pie, bar, stem = SEATS[k]
        for i in (pie, stem):
            a, b = (shape(parse(run["paths"][j-1])).buffer(0) for j in (i, bar))
            area = a.intersection(b).area
            contacts.append([i, bar, round(area, 3)])
            if area > .01:
                failures.append(f"第{i}、{bar}笔接触处重叠 {area:.2f}")
    return contacts, failures


def main(out):
    from bench.rejected_report import candidate, donor_holds
    held = donor_holds()
    results = {}
    for k, focus in CASES.items():
        run = candidate(out, k, held)
        contacts, errors = assertions(k, run)
        failed = [i for i,c in enumerate(run["checks"],1) if c["reason"]]
        results[k] = dict(state=run["state"], focus=focus, failed=failed,
                          focus_failed=sorted(set(focus) & set(failed)),
                          contacts=contacts, errors=errors, possible_contacts=list(possible_contacts(run)))
    (out/"regression.json").write_text(json.dumps(results, ensure_ascii=False, indent=2)+"\n")
    for k, r in results.items():
        if r["errors"]:
            print(k, *r["errors"])
    print("人工指出笔号", sum(map(len, CASES.values())), "轮廓待复核",
          sum(len(r["focus_failed"]) for r in results.values()))
    passed = sum(not r["errors"] and r["state"] == "机器通过" for r in results.values())
    print("整字通过", passed, "/", len(results))
    return int(passed != len(results))


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--run", action="store_true", help="generate a new build directory")
    parser.add_argument("--before", type=Path, help="also refresh the comparison page")
    args = parser.parse_args()
    if args.run:
        if args.out.parent != Path("build") or args.out.exists():
            parser.error("choose a new build/<name> directory")
        proc = subprocess.run([sys.executable, "generate.py", "".join(CASES),
                               "--out", args.out.name, "-j", "6"])
        if proc.returncode and not (args.out/"summary.json").exists():
            sys.exit(proc.returncode)
    status = main(args.out)
    if args.before:
        from bench.rejected_report import report
        report(args.before, args.out)
    sys.exit(status)
