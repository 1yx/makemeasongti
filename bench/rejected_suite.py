"""Fixed human regression cases. A machine pass never changes donor status."""
import json
import sys
import subprocess
from itertools import combinations
from pathlib import Path

from engine.outlines import parse, shape

CASES = json.loads(Path(__file__).with_name("rejected_cases.json").read_text())
REJECTED_OUTLINES = json.loads(Path(__file__).with_name("rejected_outlines.json").read_text())
FRAME_STARTS = {"翻": 8, "潘": 11}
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
    for slot, path in REJECTED_OUTLINES.get(k, {}).items():
        # A different SVG encoding of the very same rejected shape still fails.
        old, new = [shape(parse(s)).buffer(0) for s in (path, run["paths"][int(slot)-1])]
        if old.symmetric_difference(new).area < .001:
            failures.append(f"第{slot}笔仍与人工驳回轮廓相同")
    if k == "辈" and checks[9]["group"] != "常规撇折 · 有 · 有 · 有 · 无":
        failures.append("第10笔应保留头尾衬线，仅头部被覆盖")
    if k == "鬓":
        bars = [shape(parse(run["paths"][i])) for i in (0, 2, 3, 4)]
        if any(a.bounds[1] <= b.bounds[3] for a,b in zip(bars,bars[1:])):
            failures.append("第1、3、4、5笔横画应自上而下分层")
    if k == "滩":
        ti, na = [shape(parse(run["paths"][i])) for i in (2,4)]
        seam = ti.intersection(na)
        if seam.area > .01 or not 0 < seam.length < 4 or ti.bounds[2] >= na.centroid.x:
            failures.append("第3、5笔应只在提尖短接")
    if k == "魅":
        from shapely.ops import unary_union
        ps = [shape(parse(path)) for path in run["paths"]]
        grid = unary_union(ps[:6])
        if (grid.geom_type != "Polygon" or len(grid.interiors) != 4
                or not grid.disjoint(unary_union(ps[9:]))
                or not unary_union(ps[7:9]).disjoint(unary_union(ps[:7]+ps[9:]))):
            failures.append("左上田格、右侧部件和下部撇折点应各自独立")
    if k in FRAME_STARTS:
        first = FRAME_STARTS[k]
        # The two corners of the shared cut must be on the horizontal
        # rails. A diagonal across the serif can pass the masked model.
        from engine.topology import frame_head
        stem, fold = [shape(parse(run["paths"][j-1])) for j in (first, first+1)]
        if frame_head(stem, fold) is None or stem.intersection(fold).area > .01:
            failures.append(f"第{first}、{first+1}笔框部接缝未对齐")
    # Endpoint seams are exclusive. Crossings in the same glyph must
    # still contain the complete rectangle shared by the two shafts.
    seams = {
        "鳍": [(9,12,25)], "齉": [(21,26,42)], "承": [(1,2,45)],
        "衷": [(6,7,55),(7,10,35)], "辈": [(1,4,45),(1,10,30)],
        "飞": [(1,3,35)], "姊": [(5,7,55)], "厦": [(10,11,60)], "瞩": [(6,7,45)],
    }
    for i,j,limit in seams.get(k, []):
        a,b = [shape(parse(run["paths"][n-1])).buffer(0) for n in (i,j)]
        joint = a.intersection(b)
        if joint.area > .01 or not 1 < joint.length < limit:
            failures.append(f"第{i}、{j}笔应短接且无重叠")
        elif k in ("姊","瞩","辈") and (i,j) != (1,10):
            axis = 1 if k == "姊" else 0
            if joint.bounds[axis+2]-joint.bounds[axis] > .01:
                failures.append(f"第{i}、{j}笔接缝偏离笔身直边")
    if k in ("承","鳍","齉"):
        i,j = {"承": (2,3), "鳍": (9,10), "齉": (28,30)}[k]
        a,b = [shape(parse(run["paths"][n-1])).buffer(0) for n in (i,j)]
        cell = a.intersection(b)
        if cell.area < 1000 or cell.envelope.area - cell.area > .01:
            failures.append(f"第{i}、{j}笔交叉区有缺口")
    if k in ("练", "炼", "镰", "霸"):
        i, j = {"练": (5, 6), "炼": (6, 7), "镰": (12, 13), "霸": (12, 17)}[k]
        a, b = [shape(parse(run["paths"][n-1])).buffer(0) for n in (i, j)]
        overlap = a.intersection(b)
        cells = [p for p in getattr(overlap, "geoms", [overlap]) if p.area > 1]
        if k == "霸":
            seam = a.boundary.intersection(b.boundary)
            if overlap.area > .01 or seam.length < 35 or seam.bounds[3]-seam.bounds[1] > .01:
                failures.append("第12、17笔应平接")
        elif (len(cells) != (1 if k == "镰" else 2) or any(
                p.minimum_rotated_rectangle.area > p.area*1.25 or p.area < 1000
                for p in cells)):
            failures.append(f"第{i}、{j}笔交叉区不完整")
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
    from engine.admission import production_seeds, vetoes
    held = donor_holds() - production_seeds(Path("data"), vetoes()).keys()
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
