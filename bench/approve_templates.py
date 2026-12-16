"""Export machine + human/Pi evidence for the exact reviewed files."""

import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generate import effective_verdict
from pi_review import binding, read, write, validate, references, MODEL


def export(base, caches):
    dest = Path("data/candidates") / base.name
    chars = read(base / "summary.json")["targets"]
    refs = references(chars)
    result = {}

    def check(folder, k, file):
        v = read(folder / "detail" / f"{k}-qa.json")
        q = effective_verdict(k, v)
        h = hashlib.sha256(file.read_bytes()).hexdigest()
        if (
            q["verdict"] == "machine_pass"
            and not q["blocking"]
            and not v.get("ownership_checks")
            and h == q["glyph_sha256"]
        ):
            return dict(
                file=str(file.relative_to("data")), sha256=h, machine=q["verdict"]
            )

    for k, r in read(Path("data/confirmed/index.json")).items():
        record = check(
            Path("build") / ("blind" if r["source"] == "v2-blind" else r["source"]),
            k,
            Path("data/confirmed") / f"{k}.json",
        )
        if (
            record
            and record["sha256"] == r["glyph_sha256"]
            and r["decision"] == "reviewed_pass"
        ):
            result[k] = dict(record, human=True)
    for k in chars:
        if k in result:
            continue
        record = check(base, k, dest / "glyphs" / f"{k}.json")
        if not record:
            continue
        expected = binding(base, k, MODEL, refs, evaluate_all=True)
        for source in [base, *caches]:
            path = source / "pi-kaishu" / f"{k}.json"
            if not path.exists():
                continue
            ai = read(path)
            if ai["binding"] != expected:
                continue
            if validate(ai, len(expected["names"]))["verdict"] != "pass":
                break
            for prefix, suffix in [("", ""), ("reference_", "-楷")]:
                image = path.parent / "images" / f"{k}{suffix}.png"
                if (
                    ai[prefix + "read"]
                    != dict(tool="read", file=image.name, image_received=True)
                    or hashlib.sha256(image.read_bytes()).hexdigest()
                    != ai[prefix + "image"]
                ):
                    raise ValueError("missing Pi image evidence " + k)
            result[k] = dict(
                record,
                pi_verdict="pass",
                image=ai["image"],
                reference_image=ai["reference_image"],
            )
            break
    write(Path("data/template-approvals.json"), result)
    print(len(result), "approved versions")


if __name__ == "__main__":
    export(Path(sys.argv[1]), list(map(Path, sys.argv[2:])))
