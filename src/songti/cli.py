"""Build Song-style stroke drawings and measure them independently."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from songti.infer import STRATEGIES


def positive(value: str) -> int:
    count = int(value)
    if count < 1:
        raise argparse.ArgumentTypeError("Choose a positive integer")
    return count


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="songti", description=__doc__)
    commands = root.add_subparsers(dest="command", required=True)

    def command(name: str, description: str, *paths: str, parallel=False, subset=False):
        cmd = commands.add_parser(name, help=description, description=description)
        for path in paths:
            cmd.add_argument(path, type=Path)
        if parallel:
            cmd.add_argument(
                "-j", "--jobs", type=positive, default=2, help="Worker processes (default 2)"
            )
        if subset:
            cmd.add_argument("--chars", help="Characters to process in inventory order")
        return cmd

    command("prepare", "Build a library from source ink, labels and donors", "source", "output")
    gen = command(
        "infer",
        "Generate new drafts from the library",
        "data",
        "output",
        parallel=True,
        subset=True,
    )
    gen.add_argument(
        "--strategy",
        choices=STRATEGIES,
        default="adaptive",
        help="Search strategy (default adaptive)",
    )

    edit = command(
        "revise",
        "Propose local geometric edits in a fresh directory",
        "data",
        "source",
        "output",
        parallel=True,
        subset=True,
    )
    edit.add_argument("--passes", help="Comma-separated repair names, in order")
    command(
        "transcribe",
        "Convert point drawings (v1 graphics.txt) to editable pen plans",
        "data",
        "graphics",
        "output",
    )
    command("assemble", "Render plans using original ink", "data", "plans", "output", subset=True)

    build = command(
        "rebuild", "Recreate drawings from public font and CSV data", "edition", "output"
    )
    sources = build.add_mutually_exclusive_group(required=True)
    sources.add_argument(
        "--download", action="store_true", help="Fetch the two files pinned in EDITION/sources.json"
    )
    sources.add_argument(
        "--files", type=Path, nargs=2, metavar=("FONT", "CSV"), help="Use existing files offline"
    )
    build.add_argument(
        "--inputs-only", action="store_true", help="Only write inputs for songti assemble"
    )

    command(
        "audit",
        "Inspect saved drawings using independent references",
        "reference",
        "drawings",
        "output",
        parallel=True,
        subset=True,
    )
    command(
        "regress",
        "Blindly inspect controls and score target strokes",
        "reference",
        "controls",
        "output",
        parallel=True,
    )
    command(
        "publish",
        "Export a fully inspected volume locally",
        "reference",
        "drawings",
        "audit",
        "output",
        parallel=True,
    )
    command("check", "Check the integrity of an exported volume", "volume")
    command(
        "centerline",
        "Convert point drawings into SVG glyphs in a new directory",
        "graphics",
        "output",
        parallel=True,
        subset=True,
    )
    command(
        "check-centerline",
        "Check a saved centerline export against the original graphics.txt",
        "graphics",
        "export",
        parallel=True,
        subset=True,
    )
    stats = command(
        "stats", "Summarize coverage by tier and initial reference", "data", "reference", "audit"
    )
    stats.add_argument("--output", type=Path, help="New directory for the tables and JSON summary")
    diff = command("compare", "Compare two audits under one inspector", "before", "after")
    diff.add_argument("--output", type=Path, help="Save paired changes in a new directory")
    return root


def dispatch(args: argparse.Namespace) -> dict:
    """Import only the chosen operation, keeping lightweight commands independent."""
    match args.command:
        case "prepare":
            from songti.prepare import prepare

            return prepare(args.source, args.output)
        case "infer":
            from songti.infer import infer

            return infer(
                args.data, args.output, chars=args.chars, jobs=args.jobs, strategy=args.strategy
            )
        case "revise":
            from songti.repair.runner import revise

            options = {"passes": args.passes} if args.passes is not None else {}
            return revise(
                args.data, args.source, args.output, chars=args.chars, jobs=args.jobs, **options
            )
        case "transcribe":
            from songti.art import transcribe

            return transcribe(args.data, args.graphics, args.output)
        case "assemble":
            from songti.art import assemble

            return assemble(args.data, args.plans, args.output, chars=args.chars)
        case "rebuild":
            from songti.rebuild import rebuild

            return rebuild(args.edition, args.output, args.files, inputs_only=args.inputs_only)
        case "audit":
            from songti.inspect.runner import audit

            return audit(
                args.reference, args.drawings, args.output, chars=args.chars, jobs=args.jobs
            )
        case "regress":
            from songti.regression import regression

            return regression(args.reference, args.controls, args.output, jobs=args.jobs)
        case "publish":
            from songti.volume import publish

            return publish(args.reference, args.drawings, args.audit, args.output, jobs=args.jobs)
        case "check":
            from songti.volume import check

            return check(args.volume)
        case "centerline":
            from songti.centerline_export import export_centerlines

            return export_centerlines(args.graphics, args.output, jobs=args.jobs, chars=args.chars)
        case "check-centerline":
            from songti.centerline_check import check_centerlines

            return check_centerlines(args.graphics, args.export, jobs=args.jobs, chars=args.chars)
        case "stats":
            from songti.statistics import summarize

            return summarize(args.data, args.reference, args.audit, args.output)
        case "compare":
            from songti.comparison import compare

            return compare(args.before, args.after, args.output)
        case _:
            raise ValueError(f"Unknown command: {args.command}")


def main(argv: list[str] | None = None) -> int:
    cli = parser()
    args = cli.parse_args(argv)
    try:
        report = dispatch(args)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        cli.exit(2, f"songti {args.command}: {exc}\n")
    # Keep long review and edit lists in the on-disk summary only.
    brief = {k: v for k, v in report.items() if k not in {"review", "characters"}}
    print(json.dumps(brief, ensure_ascii=False, allow_nan=False))
    return int(any(report.get(field) for field in ("missing", "unavailable", "flagged")))
