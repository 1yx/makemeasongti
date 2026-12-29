"""Re-cut saved drawings with the engine, then inspect both sets independently."""

import argparse
import json
from pathlib import Path

from songti.art import assemble
from songti.comparison import compare
from songti.files import filename, read, verified
from songti.inspect.runner import audit
from songti.repair.rules import DEFAULT
from songti.repair.runner import revise

VOLUME = Path(__file__).resolve().parents[1] / "volume"


def review(
    packs: Path, output: Path, *, edition: Path, chars: str | None, passes: str, jobs: int
) -> dict:
    library, reference = packs / "library", packs / "reference"
    if list(read(library / "input.json").items()) != list(read(reference / "input.json").items()):
        raise ValueError("The library and reference inventories must match")
    output.mkdir(parents=True)
    # Recreate the exact samples used by the original inspection. Sampling the
    # exported Béziers again would introduce a different set of points.
    originals = output / "drawings"
    assemble(library, edition, originals, chars=chars)
    with (VOLUME / "evidence.jsonl").open("rb") as stream:
        for raw in stream:
            proof = json.loads(raw)
            char = proof["char"]
            if chars is None or char in chars:
                name = filename(char)
                verified(originals / "glyphs" / name, proof["sha256"])
                verified(VOLUME / "glyphs" / name, proof["published"])
    candidates = output / "candidates"
    edits = revise(library, originals, candidates, chars=chars, jobs=jobs, passes=passes)
    if edits["missing"] or edits["unavailable"]:
        raise ValueError(f"Incomplete revision. See {candidates / 'summary.json'}")

    # Finish generation before either audit. Prior release verdicts are never inputs.
    before, after = output / "before", output / "after"
    audit(reference, originals, before, chars=chars, jobs=jobs)
    audit(reference, candidates, after, chars=chars, jobs=jobs)
    return compare(before, after, output / "comparison")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packs", type=Path, help="Local engine library/ and reference/ parent")
    parser.add_argument("output", type=Path, help="New directory for candidates and reports")
    parser.add_argument("--edition", type=Path, required=True, help="Matching engine pen plans")
    parser.add_argument("--chars", help="Characters to check (default: full volume)")
    parser.add_argument("--passes", default=DEFAULT, help="Comma-separated engine revision rules")
    parser.add_argument("-j", "--jobs", type=int, default=2)
    args = parser.parse_args()
    try:
        result = review(**vars(args))
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False))
    return int(bool(result["after"]["review"] or result["after"]["missing"]))


if __name__ == "__main__":
    raise SystemExit(main())
