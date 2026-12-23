"""Compare vertical-lift partitions offline. Run python -m bench.lift_forms --help."""

import argparse
import json
import math
from collections import Counter
from pathlib import Path

from shapely.geometry import LineString

from engine.admission import production_seeds, read, vetoes
from engine.compound_geometry import decompose
from engine.contour_model import fit, score
from engine.exposed_edges import check
from engine.exposed_edges import fit as edge_fit
from engine.outline_bank import append_sample
from engine.outline_gate import OutlineGate
from engine.reference_pool import sample


def compare(folder, bank, threshold):
    catalog = read(folder / "catalog.json")["characters"]
    seeds = production_seeds(Path("data"), vetoes())
    gate = OutlineGate(bank, "")
    cases = []
    failed = []
    for k, vs in gate.vectors.items():
        for i, v in enumerate(vs):
            if not v or v[0] != "垂竖提" or catalog[k]["sequence"][i][0] != "竖提":
                continue
            g = read(seeds[k][0] if k in seeds else folder / "glyphs" / f"{k}.json")
            one = {
                "labels": [],
                "records": [],
                "edges": [],
                "originals": {},
                "profiles": [],
            }
            try:
                a, b = decompose(g["medians"][i], "竖提")
                ratio = LineString(b).length / LineString(a).length
                append_sample(one, k, i + 1, "竖提", v, g)
            except (ValueError, ZeroDivisionError) as e:
                failed.append([k, i + 1, str(e)])
                continue
            cases.append(
                (k, i + 1, tuple(v), one["ratios"]["0"], ratio, sample(one, 0))
            )
    gate.close()
    rows = []
    totals = {}
    for k, slot, v, u, w, (record, edge) in cases:
        row = {
            "字": k,
            "笔号": slot,
            "五维": v,
            "外框比": u,
            "笔段比": w,
            "冲突": (u < threshold) != (w < threshold),
            "临界": min(abs(u - threshold), abs(w - threshold)) <= 0.02,
        }
        candidates = sorted(
            (r for r in cases if k != r[0] and v == r[2]),
            key=lambda r: abs(math.log(r[3] / u)),
        )
        for mode, index, value in [
            ("原分类", None, None),
            ("外框", 3, u),
            ("笔段", 4, w),
        ]:
            refs = {}
            for r in candidates:
                if index and (r[index] < threshold) != (value < threshold):
                    continue
                refs.setdefault(r[0], r[5])
            values = list(refs.values())[:5]
            reason = "缺样"
            if len(values) >= 2:
                try:
                    reason = (
                        score(fit([z[0] for z in values], v[0]), record, v[0])["reason"]
                        or check(edge, edge_fit([z[1] for z in values]), v)
                        or "通过"
                    )
                except ValueError:
                    reason = "无法对齐"
            row[mode] = {"独立字数": len(refs), "参考": list(refs)[:5], "结果": reason}
            totals.setdefault(mode, Counter())[reason] += 1
        rows.append(row)
    return {"实验阈值": threshold, "汇总": totals, "定位失败": failed, "明细": rows}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "folder", type=Path, help="snapshot with catalog.json and glyphs/"
    )
    parser.add_argument("bank", type=Path, help="outline-bank.npz")
    parser.add_argument("--threshold", type=float, default=0.43)
    args = parser.parse_args()
    print(
        json.dumps(
            compare(args.folder, args.bank, args.threshold),
            ensure_ascii=False,
            indent=2,
        )
    )
