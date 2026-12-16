"""Review the first thousand with Pi, reusing only identical, verified image reviews."""

import sys
import hashlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pi_review import (
    binding,
    MODEL,
    read,
    references,
    review,
    validate,
    write,
)

p = Path("build/gsc1_strict1000")
cs = read(Path("build/gsc1/plan.json"))["chars"][:1000]
refs = references(cs)
caches = [
    Path("build") / x
    for x in "assign9 contact9 edge9 strict9 gsc1_production ids1 topology1 tip1 spur3 crossfinal overlap14 shapefinal guardcap guard19 pie1 boat1 extra3 recut_final/round01 recut_v2 gsc1/round01 gsc1/round02 gsc1".split()
]


def cached(k):
    expected = binding(p, k, MODEL, refs, evaluate_all=True)
    for folder in [p, *caches]:
        root = folder / "pi-kaishu"
        f = root / f"{k}.json"
        if not f.exists():
            continue
        try:
            ai = read(f)
            if ai["binding"] != expected:
                continue
            verdict = validate(ai, len(expected["names"]))
            for prefix, suffix in [("", ""), ("reference_", "-楷")]:
                if prefix and k not in refs:
                    continue
                image = root / "images" / f"{k}{suffix}.png"
                if (
                    ai[prefix + "read"]
                    != dict(tool="read", file=image.name, image_received=True)
                    or hashlib.sha256(image.read_bytes()).hexdigest()
                    != ai[prefix + "image"]
                ):
                    raise ValueError()
            return dict(
                source=str(folder.relative_to("build")),
                glyph=expected["glyph"],
                **verdict,
            )
        except (ValueError, KeyError, OSError):
            continue


def snapshot():
    available = {k: cached(k) for k in cs}
    write(p / "pi-results.json", available)
    return "".join(k for k, v in available.items() if not v)


if __name__ == "__main__":
    assert (
        read(p / "plan.json")["chars"] == cs and not read(p / "summary.json")["failed"]
    )
    missing = snapshot()
    for batch in (5, 1, 1):
        if not missing:
            break
        review(p, missing, MODEL, batch, 4, True, evaluate_all=True)
        missing = snapshot()
    if missing:
        raise SystemExit("Pi review incomplete " + missing)
