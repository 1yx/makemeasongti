"""Paired control on previously untested, confirmed glyphs. Keep Tier 1 excluded."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generate import generate, package, retry
from recursive import read, save


def cohort(chars):
    seen = set(
        "".join(
            Path(f"fixtures/{f}.txt").read_text().strip() for f in ["blind", "water"]
        )
    )
    out = []
    for k in chars:
        review = Path(f"data/reviews/{ord(k):x}.json")
        if (
            k not in seen
            and review.exists()
            and Path(f"data/reviewed/{k}.json").exists()
            and read(review).get("confirmed")
        ):
            out.append(k)
    return "".join(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("run", type=Path)
    parser.add_argument("-j", type=int, default=2)
    args = parser.parse_args()
    plan = read(args.run / "plan.json")
    chars = plan["chars"]
    batch = cohort(chars)
    out = args.run / "control"
    out.mkdir()
    save(out / "plan.json", dict(chars=batch, excluded=chars))
    print(len(batch), flush=True)
    generate(batch, out, args.j, chars)
    for local in (False, True):
        retry(batch, out, args.j, local, chars)
    package(batch, out)
