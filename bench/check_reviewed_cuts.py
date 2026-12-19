"""Verify reviewed P0 strokes against frozen outlines and both fresh runs."""

import json
import sys
from pathlib import Path

from shapely.ops import unary_union

from bench.order_report import run
from engine.outlines import parse, shape

UNCHANGED = {
    "牺": 2,
    "矫": 2,
    "鹉": 4,
    "矮": 2,
    "躏": 5,
    "揭": 12,
    "歇": 9,
    "蔼": 14,
    "褐": 14,
    "蝎": 15,
    "凸": 4,
    "收": 1,
    "顽": 4,
    "顾": 4,
    "望": 3,
    "兢": 7,
    "撬": 11,
    "赞": 6,
    "耀": 6,
}
RECUT = {"者": 4, "砚": 8, "储": 8, "撮": 10, "嗜": 7, "翩": 7}


def verify(root, work):
    dest = root / "review25"
    dest.mkdir(exist_ok=True)
    items = []
    for k, n in (RECUT | UNCHANGED | {"赋": 8}).items():
        extra = k not in RECUT and k not in UNCHANGED
        strict = work / ("checkextra" if extra else "final25")
        order = work / ("orderextra" if extra else "order25")
        old = (
            json.loads((dest / f"{k}.json").read_text())["old"]
            if (dest / f"{k}.json").exists()
            else json.loads((root / "repair412" / f"{k}.json").read_text())["new"]
        )
        new = run(strict, k, set())
        control = run(order, k, set())
        assert new["status"] == control["status"] == "通过", k
        assert new["paths"] == control["paths"], k
        assert old["checks"][n - 1]["reason"], k
        parts = [shape(parse(p)) for p in new["paths"]]
        assert all(
            p.geom_type == "Polygon" and p.is_valid and not p.interiors for p in parts
        ), k
        ink = shape(
            parse(
                json.loads(Path(f"data/font-inputs/{ord(k):x}.json").read_text())[
                    "path"
                ]
            )
        )
        assert unary_union(parts).symmetric_difference(ink).area < 0.001, k
        changes = [
            i
            for i, (a, b) in enumerate(zip(old["paths"], parts, strict=True), 1)
            if shape(parse(a)).symmetric_difference(b).area > 0.001
        ]
        if k in UNCHANGED:
            assert not changes, k
        if k in RECUT:
            assert n in changes, k
        if extra:
            assert 3 in changes and 4 in changes, k
        d = json.loads((strict / "detail" / f"{k}.json").read_text())
        rules = list(dict.fromkeys(c["rule"] for c in d["changes"] if c.get("rule")))
        notes = [""] * len(parts)
        for i, r in enumerate(d["outline_gate"]["checks"]):
            if "rail_check" in r:
                notes[i] = (
                    str(r["rail_check"]["previous"])
                    + "，复测宽度 "
                    + str(r["rail_check"]["width"])
                )
            elif "native_check" in r:
                notes[i] = r["native_check"]["previous"] + "，原字笔缘复核通过"
        group = "额外通过" if extra else "重新切分" if k in RECUT else "原轮廓通过"
        labels = [""] * len(parts)
        if not extra:
            labels[n - 1] = "人工驳回" if k in RECUT else "人工通过"
        items.append({"k": k, "group": group, "reasons": [], "start": n})
        (dest / f"{k}.json").write_text(
            json.dumps(
                {
                    "old": old,
                    "new": new,
                    "changes": changes,
                    "failed": [],
                    "notes": notes,
                    "labels": labels,
                    "rules": rules,
                },
                ensure_ascii=False,
            )
        )
        print(k, n, changes)
    (dest / "index.json").write_text(json.dumps(items, ensure_ascii=False))
    page = (
        Path(__file__)
        .with_name("repair_report.html")
        .read_text()
        .replace("repair412/", "review25/")
        .replace("原 412 字 · 另列新增待复核", "25 笔人工对照 · 另列额外通过")
        .replace("412 字切分回归", "25 笔切分回归")
        .replace(
            "['切分变化后通过','轮廓不变复核通过','仍待复核','新增待复核']",
            "['重新切分','原轮廓通过','额外通过']",
        )
    )
    (root / "review25.html").write_text(page)


if __name__ == "__main__":
    verify(*map(Path, sys.argv[1:]))
