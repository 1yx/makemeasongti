"""Evaluate saved judgments against labels revealed only after inspection."""

from collections import Counter, defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.files import checksum, filename, read, verify_snapshot, write
from songti.inspect.runner import Sample, inspect_samples


def score(labels: list, judgments: dict) -> dict:
    """Count recall at the named stroke. A different defect cannot earn a hit."""
    identities = {(label["group"], label["char"]) for label in labels}
    if not identities or len(identities) != len(labels) or identities != judgments.keys():
        raise ValueError("Duplicate or incomplete regression set")
    groups = defaultdict(Counter)
    examples = []
    for label in labels:
        group, char, expected = label["group"], label["char"], label["sha256"]
        record = judgments[(group, char)]
        if record["char"] != char or record["sha256"] != expected:
            raise ValueError(f"Version mismatch for {group}/{char}")
        focus = set(label["focus"])
        events = record["issues"]
        found = {i for item in events for i in item["strokes"] if i}
        groups[group].update(
            glyphs=1,
            flagged=bool(events),
            clean=not events,
            explicit_glyphs=bool(focus),
            target_strokes=len(focus),
            target_hits=len(focus & found),
            any_target=bool(focus & found),
            all_target=bool(focus and focus <= found),
            unrelated_only=bool(events and focus and not focus & found),
        )
        examples.append(
            dict(
                label,
                target_hits=sorted(focus & found),
                missed=sorted(focus - found),
                events=events,
            )
        )
    return dict(
        counts={group: {k: int(v) for k, v in counts.items()} for group, counts in groups.items()},
        rows=examples,
    )


def regression(reference: Path, controls: Path, out: Path, *, jobs: int) -> dict:
    """Run all groups together, using neutral paths with no old review metadata."""
    fingerprint = verify_snapshot(controls)
    art = sorted(controls.glob("*/glyphs/*.json"), key=checksum)
    out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=out.parent) as stage:
        samples = []
        lookup = {}
        for index, original in enumerate(art):
            key = f"{index:x}"
            target = Path(stage) / (key + ".json")
            target.write_bytes(original.read_bytes())
            char = read(target)["char"]
            if original.name != filename(char):
                raise ValueError(f"Unexpected sample identifier: {original.name}")
            samples.append(Sample(key, char, target))
            lookup[key] = original.parent.parent.name, char
        inspect_samples(samples, reference, out, jobs)
    if verify_snapshot(controls) != fingerprint:
        raise ValueError("Regression data changed during inspection")
    measured = {lookup[k]: value for k, value in read(out / "results.json").items()}
    evaluation = score(read(controls / "labels.json"), measured)
    evaluation["controls"] = fingerprint
    evaluation["summary"] = checksum(out / "summary.json")
    write(out / "evaluation.json", evaluation)
    return evaluation["counts"]
