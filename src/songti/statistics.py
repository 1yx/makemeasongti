"""Reproduce tier and reference coverage from an existing independent audit.

Group membership comes from the input packs, including for missing glyphs. A
later change of motion reference during inspection does not change the cohort.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import Path

from songti.comparison import STATES, Audit, state
from songti.files import new_directory, read, verify_snapshot, write


def _totals(rows: list[dict]) -> dict:
    counts = Counter(state(row) for row in rows)
    return dict(
        total=len(rows),
        strokes=sum(row["strokes"] for row in rows),
        **{kind: counts[kind] for kind in STATES},
        percent=round(100 * counts["passed"] / len(rows), 3),
    )


def summarize(data: Path, reference: Path, folder: Path, output: Path | None = None) -> dict:
    """Check a full or partial audit and report counts without modifying it."""
    audit = Audit.load(folder)
    inputs = verify_snapshot(data)
    references = verify_snapshot(reference)
    if audit.meta["references"] != references:
        raise ValueError("Reference pack differs from the one used in this audit")
    table = read(reference / "input.json")
    local = read(data / "input.json")
    if list(table.items()) != list(local.items()):
        raise ValueError("Library and reference inventories differ")
    rows = list(audit.rows.values())
    keys = [r["char"] for r in rows]
    chosen = set(keys)
    if [c for c in table if c in chosen] != keys:
        raise ValueError("Audit is outside the inventory or out of order")

    catalog = read(data / "catalog.json")["characters"]
    traces = read(reference / "traces.json")
    tiers = defaultdict(list)
    sources = defaultdict(list)
    issues = Counter()
    for row in rows:
        char = row["char"]
        # The catalog may contain additional donors. Only the audit sets
        # the denominator, and every audited character belongs to both groups.
        if char not in catalog or catalog[char].get("tier") not in (0, 1, 2, 3):
            raise ValueError(f"Missing or unsupported tier for {char}")
        tier = catalog[char]["tier"]
        source = traces[char][0].partition("/")[0] if char in traces else "supplementary"
        tiers[str(tier)].append(row)
        sources[source].append(row)
        issues.update({issue["kind"] for issue in row["issues"]})
    overall = _totals(rows)
    if overall["strokes"] != audit.meta["strokes"] or dict(issues) != audit.meta["issues"]:
        raise ValueError("Audit totals disagree with the individual records")
    report = dict(
        inventory=len(table),
        overall=overall,
        tiers={t: _totals(tiers[t]) for t in ("1", "2", "3", "0") if t in tiers},
        sources={name: _totals(group) for name, group in sources.items()},
        issues=dict(sorted(issues.items(), key=lambda pair: (-pair[1], pair[0]))),
        audit=audit.fingerprint,
        inspector=audit.meta["inspector"],
        references=references,
        inputs=inputs,
    )
    if output is not None:
        with new_directory(output) as dest:
            write(dest / "summary.json", report)
            (dest / "report.md").write_text(markdown(report), encoding="utf-8")
    return report


def _cell(text: str) -> str:
    return " ".join(text.replace("|", "\\|").replace("<", "&lt;").split())


def _row(label: str, group: dict) -> str:
    columns = ("total", "strokes", "passed", "review", "missing")
    numbers = "|".join(f"{group[key]:,}" for key in columns)
    rate = 100 * group["passed"] / group["total"]
    return f"|{_cell(label)}|{numbers}|{rate:.2f}%|"


def markdown(report: dict) -> str:
    overall = report["overall"]
    labels = {"1": "一级", "2": "二级", "3": "三级", "0": "规范表外"}
    table = [
        "|范围|字数|实测笔数|通过|有稿待核|缺稿|通过率|",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    lines = [
        "# 字稿独立验收统计",
        "",
        f"本次核验 {overall['total']:,} 字，原字表共 {report['inventory']:,} 字。通过率以本次核验范围为分母，包含缺稿。实测笔数只统计进入逐笔检查的稿件。",
        "",
        "## 按字表分级",
        "",
        *table,
        *[_row(labels[k], v) for k, v in report["tiers"].items()],
        _row("合计", overall),
        "",
        "## 按初始对照资料分组",
        "",
        "分组按验收前可用的资料确定。缺稿仍计入原组，后续改用其他轨迹不影响分母。",
        "",
        *table,
        *[_row("补充资料" if k == "supplementary" else k, v) for k, v in report["sources"].items()],
        _row("合计", overall),
    ]
    if report["issues"]:
        lines.extend(
            [
                "",
                "## 发现的问题",
                "",
                "同一字的同类问题只计一次。不同类别可能涉及同一个字。",
                "",
                "|类别|涉及字数|",
                "|---|---:|",
                *[f"|{_cell(k)}|{n:,}|" for k, n in report["issues"].items()],
            ]
        )
    lines.extend(["", "## 运行记录", ""])
    for field in ("audit", "inspector", "references", "inputs"):
        lines.append(f"- {field} `{report[field]}`")
    return "\n".join(lines) + "\n"
