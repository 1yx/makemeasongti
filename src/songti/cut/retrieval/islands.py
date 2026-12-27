"""Propose donors for a detached component when a coarse skeleton is unreliable."""

from contextvars import ContextVar

import numpy as np
import shapely as sh
from shapely.ops import unary_union

from songti.cut.library import active_library
from songti.cut.projection import Projection, raster, region_mask
from songti.cut.retrieval.spatial_retry import consistent
from songti.geometry import shape

# Only the last-resort detached layout supplies these measured target regions.
# There is no persistent exception list. Each entry is local to one attempt.
region_ink = ContextVar("region_ink", default=None)


def topology(ink):
    """Count counters separately on each connected component."""
    return sorted(len(part.interiors) for part in sh.get_parts(ink) if part.geom_type == "Polygon")


def supports(region, source) -> bool:
    """Require the same holes and majority ink support in both directions."""
    from songti.cut.retrieval.transfer import fit

    if not source or region.is_empty or not region.is_valid:
        return False
    outlines, frame, _ = source
    template = unary_union([shape(loops) for loops in outlines])
    if template.is_empty or not template.is_valid or topology(template) != topology(region):
        return False
    bounds = np.array(region.bounds).reshape(2, 2)
    expected = region_mask(region) > 0
    projected = (
        np.maximum.reduce(
            [raster([fit(p, frame, bounds) + [0, 110] for p, *_ in rings]) for rings in outlines]
        )
        > 0
    )
    overlap = np.count_nonzero(projected & expected)
    return 2 * overlap > max(np.count_nonzero(projected), np.count_nonzero(expected))


def supported_operand(char, ids, candidate, start) -> bool:
    """Compare like-for-like skeletons for the same operand in the same role.

    The candidate's actual contour still has to fit the detached target ink.
    A similar sequence or a common component name by itself is insufficient.
    """
    from songti.cut.retrieval.transfer import donor, target_relations

    regions = region_ink.get()
    if not regions or candidate == char or tuple(ids) not in regions:
        return False
    positions = active_library().positions
    wanted = positions.targets.get((char, tuple(ids)))
    if not wanted or positions.sources.get((candidate, start, len(ids))) != wanted:
        return False
    target = target_relations(char, tuple(ids))
    source = target_relations(candidate, tuple(range(start, start + len(ids))))
    if target is None or source is None or not consistent(target, source):
        return False
    return supports(regions[tuple(ids)], donor(candidate, start, len(ids)))


def align_islands(projection: Projection, groups) -> Projection:
    """Align guides and outlines to each component's ink distribution.

    Nonlinear registration invalidates the straight donor seams. Recover
    contacts from native corners for this trial and leave the input unchanged.
    """
    from songti.cut.retrieval.skeleton_projection import register_mass

    paths = list(projection.paths)
    guides = list(projection.guides)
    for ids, region in groups:
        local = [paths[i] for i in ids]
        if not local or any(len(contours) != 1 for contours in local):
            raise ValueError("Island registration needs single-ring stroke contours")
        outlines, lines = register_mass(region_mask(region), local, [guides[i] for i in ids])
        for i, outline, line in zip(ids, outlines, lines, strict=True):
            paths[i], guides[i] = outline, line
    return Projection(paths, guides, projection.matches, [], {})
