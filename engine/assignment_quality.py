"""Evaluate whole stroke assignments, never individual cells of a crossing."""

import numpy as np
import shapely as sh


def assign_faces(faces, shapes, scores, mode):
    """Cover unclaimed ink, never fill a missing slot by copying claimed ink."""
    # Assign a face to both strokes when donor ink crosses.
    # Buffered guides can cover less than half a crossing cell. Try both
    # owners when the guides agree, then require the normal ownership audit.
    minimum, gap = (0.42, 0.42) if mode == 11 else (0.53, 0.23)
    owner = (scores > minimum) & (scores >= scores.max(1)[:, None] - gap)
    for i, f in enumerate(faces):
        if not owner[i].any():
            m = (
                scores[i].argmax()
                if scores[i].max() > 0.02
                else np.argmin(
                    np.where(
                        scores[i] >= 0,
                        sh.distance(shapes, f.representative_point()),
                        np.inf,
                    )
                )
            )
            owner[i, m] = True

    return owner


def reversed_axis(name, part, prior):
    if name not in ("横", "竖") or part.is_empty or prior.is_empty:
        return False
    axis = int(name == "竖")

    def spans(g):
        x, y, right, top = g.bounds
        size = (right - x, top - y)
        return size[axis], size[1 - axis]

    along, across = spans(part)
    length, width = spans(prior)
    # A compact end or a slanted sweep alone cannot establish a reversed axis.
    return length > 1.5 * width and across > max(2 * along, 1.5 * width)


def review_rank(candidate):
    """Prefer coherent regions, then fewer flagged strokes. Ties keep retrieval order."""
    result, _, gate = candidate
    parts, priors = result[:2]
    rows = gate["checks"]
    broken = 0
    for row, part, prior in zip(rows, parts, priors, strict=True):
        broken += (
            part.is_empty
            or part.geom_type != "Polygon"
            or not part.is_valid
            or bool(part.interiors)
            or reversed_axis(row["name"], part, prior)
            or row["reason"]
            in {"笔画区域重复", "交叉区存在多重归属", "非贯穿接触端重叠"}
        )
    return (
        bool(gate.get("rejected_layout")),
        broken,
        sum(bool(r["reason"]) for r in rows),
    )


def audit_axes(rows, parts, priors):
    for row, part, prior in zip(rows, parts, priors, strict=True):
        if reversed_axis(row["name"], part, prior):
            row["reason"] = row["reason"] or "笔身主方向与笔名相反"
            row["axis_conflict"] = True
    return rows
