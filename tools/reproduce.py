"""Rebuild an authored volume from portable local packs and inspect it from scratch.

Run in a directory with Node, Playwright and the required fonts. The output
must be new. No previous verdicts are reused and no uploads are performed.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from songti.art import assemble
from songti.files import read, verify_snapshot, write
from songti.inspect.runner import audit
from songti.regression import regression
from songti.volume import check, publish


def progress(total: int) -> dict:
    return {
        "title": "全表重建与独立验收",
        "volume": "volume",
        "flows": [
            {
                "title": "修订版",
                "note": "按原字和笔画方案重建。对照组单独计数。",
                "total": total,
                "steps": [
                    ["assemble", "装配笔画", "drawings"],
                    ["browser", "浏览器测量", "audit"],
                    ["inspect", "独立逐笔验收", "audit"],
                ],
            },
        ],
    }


def run(packs: Path, output: Path, jobs: int, edition: Path | None = None) -> int:
    if jobs < 1:
        raise ValueError("Choose a positive worker count")
    library = packs / "library"
    plans = edition if edition is not None else packs / "edition"
    refs, controls = packs / "reference", packs / "controls"
    if output.exists():
        raise FileExistsError(f"Expected a new directory: {output}")
    inventory = read(library / "input.json")
    if not inventory or list(inventory.items()) != list(read(refs / "input.json").items()):
        raise ValueError("Mismatched inventories")
    source = verify_snapshot(library)
    output.mkdir(parents=True)
    watch = output / "progress.json"
    write(watch, progress(len(inventory)))
    print(f"Monitor configuration: {watch}", file=sys.stderr, flush=True)
    drawings = output / "drawings"
    assembly = assemble(library, plans, drawings)
    contrasts = regression(refs, controls, output / "regression", jobs=jobs)
    measured = audit(refs, drawings, output / "audit", chars=None, jobs=jobs)
    result = dict(library=source, assembly=assembly, controls=contrasts, audit=measured)
    if not measured["flagged"]:
        volume = output / "volume"
        publish(refs, drawings, output / "audit", volume)
        result["volume"] = check(volume)
    write(output / "report.json", result)
    print(json.dumps({k: measured[k] for k in ("total", "passed", "flagged", "strokes")}))
    return int(bool(measured["flagged"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packs", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("-j", "--jobs", type=int, default=2)
    parser.add_argument(
        "--edition", type=Path, help="Directory containing plans/ (default: PACKS/edition)"
    )
    args = parser.parse_args()
    try:
        return run(args.packs, args.output, args.jobs, args.edition)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    raise SystemExit(main())
