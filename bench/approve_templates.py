"""Export machine + human evidence for the exact reviewed files."""

import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generate import effective_verdict
from engine.admission import read
from engine.rejected_layout import ledger, repair_proof
from recursive import save


def export():
    result = {}

    def check(folder, k, file):
        v = read(folder / "detail" / f"{k}-qa.json")
        glyph = read(file)
        q = effective_verdict(k, v, glyph)
        h = hashlib.sha256(file.read_bytes()).hexdigest()
        if (
            q["verdict"] == "machine_pass"
            and not q["blocking"]
            and not v.get("ownership_checks")
            and h == q["glyph_sha256"]
        ):
            record = dict(file=str(file.relative_to("data")), sha256=h, machine=q["verdict"])
            if k in ledger():
                repair = repair_proof(ledger()[k], glyph)
                if not repair or v.get("quad_checks", {}).get("issues") != []:
                    return None
                record.update(repair=repair, quad="pass", qa_sha256=h)
            return record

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
    save(Path("data/template-approvals.json"), result)
    print(len(result), "approved versions")


if __name__ == "__main__":
    export()
