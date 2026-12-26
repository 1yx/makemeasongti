"""Describe observed per-character search costs, including retries that kept the first draft.

This read-only report never opens an audit. Durations overlap across workers.
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from math import ceil, fsum, isfinite
from pathlib import Path
from statistics import median

from songti.files import filename, read, verify_snapshot

MODES = ("fast", "wide", "deep")


def _timings(path: Path, inventory: set[str], selected: set[str]) -> tuple[dict, int]:
    """A resumed run may log a character twice. Keep only its latest complete line."""
    latest = {}
    observations = 0
    with path.open("rb") as log:
        for number, raw in enumerate(log, 1):
            if not raw.endswith(b"\n"):
                break  # The writer may still be appending this line.
            row = json.loads(raw)
            char = row["char"]
            duration = row["seconds"]
            if (
                char not in inventory
                or type(duration) not in (int, float)
                or not isfinite(duration)
                or duration < 0
                or type(row["missing"]) is not bool
                or row["search"] not in ((None,) if row["missing"] else MODES)
            ):
                raise ValueError(f"Invalid timing on line {number}")
            if char in selected:
                observations += 1
                latest[char] = row
    return latest, observations


def _route(folder: Path, row: dict, strategy: str) -> str:
    if row["missing"]:
        return "missing"
    winner = row["search"]
    if strategy != "adaptive":
        return winner
    path = folder / "search" / filename(row["char"])
    if not path.is_file():
        return "unknown"
    trace = read(path)
    tried = tuple(step["search"] for step in trace.get("attempts", []))
    if trace.get("search") != winner or tried != MODES[: len(tried)] or winner not in tried:
        return "unknown"
    return "+".join(tried)


def _numbers(times: list[float], total: float) -> dict:
    ordered = sorted(times)
    seconds = fsum(ordered)
    return dict(
        count=len(ordered),
        seconds=round(seconds, 3),
        share=round(100 * seconds / total, 2) if total else None,
        median=round(median(ordered), 4) if ordered else None,
        p95=ordered[ceil(len(ordered) * 0.95) - 1] if ordered else None,
    )


def profile(folder: Path, gsc: Path | None = None) -> dict:
    run = read(folder / "run.json")
    inventory = set(run["characters"])
    selected = inventory
    if gsc is not None:
        if verify_snapshot(gsc) != run["inputs"]:
            raise ValueError("Timing and tier data come from different libraries")
        table = read(gsc / "catalog.json")["characters"]
        selected = {c for c in inventory if table[c].get("tier") in (1, 2, 3)}

    latest, observations = _timings(folder / "timings.jsonl", inventory, selected)
    groups = defaultdict(list)
    for row in latest.values():
        route = _route(folder, row, run["strategy"])
        groups[route, row["search"]].append(row["seconds"])

    slowest = sorted(latest.values(), key=lambda item: (-item["seconds"], item["char"]))
    durations = [item["seconds"] for item in slowest]
    total = fsum(durations)
    return dict(
        selected=len(selected),
        observations=observations,
        latest=_numbers(durations, total),
        slowest_5_percent=_numbers(durations[: ceil(len(durations) / 20)], total),
        routes=[
            dict(tried=tried, winner=winner, **_numbers(times, total))
            for (tried, winner), times in sorted(groups.items())
        ],
        slowest=slowest[:10],
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="An infer output directory")
    parser.add_argument(
        "--gsc", type=Path, metavar="LIBRARY", help="Only tiers 1–3 in this library"
    )
    args = parser.parse_args()
    try:
        report = profile(args.folder, args.gsc)
    except (OSError, KeyError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
