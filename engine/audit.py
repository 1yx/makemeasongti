"""Recheck serialized output, independent of the template and repair logs."""

import json
import os
import sys
from pathlib import Path

from outlines import parse, shape
from ownership import inspect
from seam_review import contact_risks
from ti_checks import apply_ti_checks
from shape_guard import apply_shape_verdict, main_parts
from outline_gate import OutlineGate
from engine import segment_checks
from engine.pie_audit import inspect_turn
from engine.native_evidence import native_fold_foot


def ownership_risks(names, polys):
    # Restoration can change a bridge even when neither stroke overlaps.
    return inspect(names, polys)[1] + list(contact_risks(polys))


def audit(glyph, names):
    # Ignore subpixel restoration patches, not disjoint stroke regions.
    polys = [shape(parse(s)) for s in glyph["strokes"]]
    return ownership_risks(names, polys)


def apply_verdict(qa, hits):
    qa["ownership_checks"] = hits
    if not hits:
        return
    v = qa["verdict"]
    for field in ("blocking", "reasons"):
        if "stroke_ownership" not in v[field]:
            v[field].append("stroke_ownership")
    v["requires_review"] = True
    v["verdict"] = "needs_review"
    for item in hits:
        for stroke in item["strokes"]:
            if stroke not in v["suspect_strokes"]:
                v["suspect_strokes"].append(stroke)
            v["stroke_checks"].append(
                dict(stroke=stroke, rule=item["rule"], detail="相邻笔画归属不符")
            )
    v["suspect_strokes"].sort()


if __name__ == "__main__":
    bank = OutlineGate(os.environ["OUTLINE_BANK"], os.environ["TARGETS"])
    base = Path(sys.argv[1])
    for char in sys.argv[2]:
        file = base / "detail" / f"{char}-qa.json"
        if not file.exists():
            continue
        qa = json.loads(file.read_text())
        d = json.loads((base / "detail" / f"{char}.json").read_text())
        names = d["names"]
        glyph = json.loads((base / "glyphs" / f"{char}.json").read_text())
        polys = [shape(parse(s)) for s in glyph["strokes"]]
        source = Path("data/font-inputs") / f"{ord(char):x}.json"
        ink = shape(parse(json.loads(source.read_text())["path"]))
        hits = ownership_risks(names, polys)
        rows = []
        # Verify the actual serialized paths with the same pre-median guides.
        # A later contour or corner waiver cannot erase a local defect.
        geometry, errors = segment_checks.check(
            names, [r.get("features") for r in d["outline_gate"]["checks"]],
            polys, d["guides"],
            [p.geom_type == "Polygon" and not p.is_empty and p.is_valid and not p.interiors
             for p in polys],
        )
        for r, poly, line in zip(
            d["outline_gate"]["checks"], polys, d["guides"], strict=True
        ):
            parts = main_parts(poly)
            detached = not parts or (
                len(parts) > 1 and parts[1].area > max(150, 0.04 * poly.area)
            )
            if not r.get("features"):
                rows.append(dict(name=r["name"], stroke=r["stroke"], detached=detached,
                                 suspect=True, distance=None, reason=r.get("reason") or "轮廓分类证据不足"))
                continue
            # Stems and falling strokes need neighbors to locate a hidden projection
            # from a missing one. Keep the full terminal span check on hooks.
            contacts = [p for p in polys if p is not poly and p.is_valid]
            neighbors = None
            if r["name"] == "撇" or (r["features"][0] in ("垂竖","变宽垂竖") and r["features"][3] == "有"):
                neighbors = contacts
            metrics = (
                bank.compare(
                    char, r["name"], r["features"], parts[0], line,
                    neighbors=neighbors, contacts=contacts,
                    ink=ink,
                )
                if parts
                else dict(reason="空笔")
            )
            if not detached and not hits and r.get("corner_check"):
                bank.confirm_corners(char, r["name"], metrics, parts[0], line, ink, contacts)
            index = r["stroke"] - 1
            # A synthetic rounded cut through a missing hook can look plausible.
            # Require the exposed arc to follow the original font boundary.
            if (not detached and r["name"] == "横折钩"
                    and r["features"][0] == "类似横折" and r["features"][4] == "无"):
                metrics["native_foot"] = native_fold_foot(parts[0], ink)
                if not metrics["native_foot"]:
                    metrics.update(reason="圆弧收尾缺少原字外缘支持", segment_error=True)
            if (r["name"] == "撇" and r["features"][0] == "长撇"
                    and not detached and index not in errors and not metrics.get("segment_error")
                    and not any(r["stroke"] in h["strokes"] for h in hits)):
                proof = inspect_turn(parts[0], ink, contacts, metrics["reason"])
                if proof:
                    metrics.update(reason="", native_turn=proof)
            if geometry[index]:
                metrics["geometry"] = geometry[index]
            if index in errors:
                metrics["reason"] = errors[index]
            metrics.pop("visible_path", None)
            rows.append(
                dict(
                    name=r["name"],
                    stroke=r["stroke"],
                    detached=detached,
                    suspect=detached or bool(metrics["reason"]),
                    distance=metrics.get("whole"),
                    **metrics,
                )
            )
        apply_shape_verdict(qa, rows)
        apply_verdict(qa, hits)
        apply_ti_checks(qa, d.get("ti_strategies", []), glyph["medians"], polys)
        file.write_text(json.dumps(qa, ensure_ascii=False, separators=(",", ":")))
        if hits:
            print(char, hits)
