"""Evidence for matching a cut to the pinned five-axis contour models."""

import numpy as np
from shapely.affinity import translate
from shapely.geometry import LineString

from songti.cut.features.contour_model import fold_anchor, sections


def native_stem(poly, ink, form, model, record):
    """Allow a narrow stem only where both edges are visible in the source font.

    A cut line inside the ink cannot establish a width. Keep the horizontal
    thickness, cap checks and all contour residuals independent of this test.
    """
    if form not in ("垂竖", "横垂折") or ink is None:
        return None
    widths = np.asarray(record[1])
    usual, margin = model[2:4]
    width = widths[-1]
    if not 0.65 * usual[-1] <= width < usual[-1] - margin[-1]:
        return None
    if np.any(abs(widths[:-1] - usual[:-1]) > margin[:-1]):
        return None
    p = np.asarray(poly.exterior.coords)
    _, low, _, high = poly.bounds
    if form == "横垂折":
        (left, high), _ = fold_anchor(p)
    else:
        left, _ = sections(
            p, 1, np.linspace(low + 0.35 * (high - low), low + 0.62 * (high - low), 21)
        )
    lo, hi = low + 0.15 * (high - low), high - 0.15 * (high - low)
    if hi - lo < 30:
        return None
    # Intersect the visible runs on the two sides at the SAME heights.
    runs = []
    # Serialized SVG coordinates are rounded. Tolerate sub-unit rounding only.
    source = ink.boundary.buffer(0.1)
    stroke = poly.boundary.buffer(0.1)
    for x in (left, left + width):
        edge = LineString([(x, lo), (x, hi)])
        runs.append(translate(edge.intersection(source).intersection(stroke), xoff=-x))
    shared = runs[0].intersection(runs[1]).length
    if shared < max(24, 0.25 * (hi - lo)):
        return None
    return dict(
        width=round(float(width), 2), reference=round(float(usual[-1]), 2), exposed=round(shared, 2)
    )


def retry_order(bad, matches, options):
    """Give each failing slot a turn before testing its second subclass."""
    queues = [
        (s, iter(options(next(m for m in matches if s in m["slots"]), s))) for s in sorted(bad)
    ]
    while queues:
        active = []
        for slot, queue in queues:
            item = next(queue, None)
            if item is not None:
                yield slot, *item
                active.append((slot, queue))
        queues = active


def frame_heads(names, matches):
    """Only transfer a covered head when the donor includes the whole joint."""
    for m in matches:
        slots = m["slots"]
        for j, label in enumerate(m.get("outline_classes", [])):
            slot = slots[j]
            if not label or not 0 < j < len(slots) - 1:
                continue
            if list(slots[j - 1 : j + 2]) != [slot - 1, slot, slot + 1]:
                continue
            if names[slot - 2 : slot + 1] != ["撇", "竖", "横折"]:
                continue
            vec = label.split(" · ")
            if vec[0:2] == ["垂竖", "直"] and vec[3] == "有":
                yield slot
