"""Last-resort whole drawings reconstructed from disconnected or touching ink."""

import shapely as sh
from shapely.ops import unary_union

from songti.cut.assignment_quality import complete_partition, review_rank
from songti.cut.joins import seam_review
from songti.cut.joins.ownership import inspect as ownership_checks
from songti.cut.layout import align_region_guides
from songti.cut.library import active_library
from songti.cut.mesh import attempt, failures, group_checks, refine
from songti.cut.projection import ProjectionMode as Mode
from songti.cut.regions.continuity import partitions
from songti.cut.retrieval.components import detached_layout
from songti.cut.retrieval.islands import region_ink
from songti.cut.retrieval.pairing import pair_regions
from songti.cut.retrieval.transfer import lookup, seq

SEARCH_ERRORS = (ValueError, sh.errors.GEOSException)


def _candidate(char, projection, method, groups=()):
    result, changes = refine(char, projection)
    if not complete_partition(result):
        return None
    parts = result[0]
    if groups:
        for ids, region in groups:
            assigned = unary_union([parts[i] for i in ids])
            if assigned.symmetric_difference(region).area > 0.001:
                return None
        align_region_guides(char, result)
    names = [s[0] for s in seq(char)]
    rows = group_checks(char, result, joint=True)
    seam_review.audit(rows, seam_review.contact_risks(parts))
    seam_review.audit(rows, ownership_checks(names, parts)[1])
    proof = dict(retrieval=method, checks=rows, passed=not failures(rows))
    return result, changes, proof


def _rank(draft):
    # Break ties by the fit of the complete set of priors to their assigned ink.
    parts, priors = draft[0][:2]
    overlap = sum(
        a.intersection(b).area / max(a.union(b).area, 1) for a, b in zip(parts, priors, strict=True)
    )
    return review_rank(draft), -overlap


def detached_retry(char):
    """Try regional alignment only when a complete physical partition is known."""
    lib = active_library()
    native = lib.ink(char).shape
    groups = detached_layout(char, lib.structures[char], lib.catalog["models"], native)
    if not groups:
        return None

    drafts = []
    original = lookup.set("regions")
    token = region_ink.set({tuple(ids): region for ids, region in groups})
    try:
        for align, window in ((False, 31), (False, 17), (False, 47), (True, 17), (True, 31)):
            try:
                projected = attempt(
                    char, Mode.STANDARD, window=window, mass_groups=groups if align else None
                )
                method = "detached-mass" if align else "detached-contours"
                candidate = _candidate(char, projected, method, groups)
            except SEARCH_ERRORS:
                continue
            if candidate:
                if candidate[2]["passed"]:
                    return candidate
                drafts.append(candidate)
    finally:
        region_ink.reset(token)
        lookup.reset(original)
    return min(drafts, key=_rank, default=None)


def native_retry(char):
    """Assign every recovered region once. Keep all remaining geometry flags."""
    drafts = []
    token = lookup.set("order")
    try:
        for groups in partitions(active_library().ink(char), len(seq(char))):
            try:
                result = pair_regions(char, *groups)
                proposal = _candidate(char, result, "continuity")
            except SEARCH_ERRORS:
                continue
            if proposal:
                if proposal[2]["passed"]:
                    return proposal
                drafts.append(proposal)
    finally:
        lookup.reset(token)
    return min(drafts, key=_rank, default=None)
