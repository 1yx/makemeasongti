"""Choose a projection and return a draft for median fitting."""

from dataclasses import dataclass, field

import shapely as sh
from shapely.ops import unary_union

from songti.cut.assignment_quality import (
    has_empty_outline,
    review_rank,
)
from songti.cut.joins import seam_review
from songti.cut.layout import solve
from songti.cut.library import active_library
from songti.cut.mesh import failures, outline_path
from songti.cut.recovery import (
    anchored_retry,
    bridge_retry,
    face_retry,
    final_recovery,
    fit_shoulders,
    overlap_retry,
    projection_retry,
    search_regions,
    spatial_recovery,
)
from songti.cut.regions.fallback import detached_retry, native_retry
from songti.cut.retrieval.components import detached_layout
from songti.cut.retrieval.rail_search import prefer_anchored
from songti.cut.retrieval.strict_ids import confirmed, prepare
from songti.cut.retrieval.transfer import lookup, spatial_sample, strict_operands
from songti.cut.retrieval.trials import layout

# A candidate holds a mesh result, its local changes, and proposal diagnostics.
# The diagnostics have no role in inspecting serialized glyphs.
Candidate = tuple[tuple, list[dict], dict]
LAYOUTS = ("order", "trace", "spatial", "component", "regions")
SEARCH_ERRORS = (ValueError, sh.errors.GEOSException)


def project(k: str, strategy: str = "fast") -> tuple[dict, dict]:
    """Return a whole drawing and a search trace for median fitting."""
    if strategy not in {"fast", "wide", "deep"}:
        raise ValueError(f"Unknown projection strategy: {strategy}")
    search = _Search(k, strategy)
    draft = search.layouts()
    proposal = search.recover(draft)
    result, changes, gate = fit_shoulders(k, *proposal)
    final, _, guides, matches, _, faces, _ = result
    return dict(
        char=k, strokes=[outline_path(g) for g in final], medians=[g.tolist() for g in guides]
    ), dict(
        projection=gate.get("retrieval"),
        unresolved=sorted(failures(gate["checks"])),
        trials=search.history,
        changes=[a.get("rule", a.get("kind")) for a in changes],
        donors=[m["char"] for m in matches if m.get("char")],
        faces=len(faces),
    )


def _covers_regions(char, result) -> bool:
    parts, *_, ink = result
    library = active_library()
    groups = detached_layout(char, library.structures[char], library.catalog["models"], ink)
    return all(
        unary_union([parts[i] for i in ids]).symmetric_difference(region).area <= 0.001
        for ids, region in groups or [(range(len(parts)), ink)]
    )


@dataclass
class _Search:
    """All retry state is local to one glyph and one search budget."""

    char: str
    strategy: str
    history: list[dict] = field(default_factory=list)
    drafts: list[Candidate] = field(default_factory=list)
    retries: list[Candidate] = field(default_factory=list)
    sampled: bool = False

    def _solve(self, mode, operands=()):
        """Scope temporary retrieval settings to exactly one attempt."""
        method = {"p0": "order", "spatial-spread": "spatial"}.get(mode, mode)
        token = lookup.set(method)
        if method == "spatial":
            sampling = spatial_sample.set("track" if mode == "spatial" else "spread")
        if mode == "p0":
            direct = strict_operands.set(operands)
        try:
            return layout(self.char, lambda: solve(self.char))
        finally:
            if mode == "spatial":
                self.sampled = spatial_sample.get() == "sampled"
            if method == "spatial":
                spatial_sample.reset(sampling)
            if mode == "p0":
                strict_operands.reset(direct)
            lookup.reset(token)

    def _record(self, mode, candidate, operands) -> bool:
        """Record the trial and check constraints specific to its layout."""
        result, _, gate = candidate
        if mode == "regions" and gate["passed"] and not _covers_regions(self.char, result):
            self.history.append(dict(mode=mode, error="stroke escaped its region"))
            return False

        event = dict(mode=mode, failed=sorted(failures(gate["checks"])))
        self.history.append(event)
        if mode == "p0":
            event["slots"] = [[i + 1 for i in op.ids] for op in operands]
            if not gate["passed"]:
                return False
            if not confirmed(operands, result, gate) or seam_review.weak_span(result):
                event["unconfirmed"] = True
                return False

        gate["retrieval"] = mode
        if not gate["passed"]:
            self.drafts.append(candidate)
            if mode in ("order", "trace", "spatial"):
                self.retries.append(candidate)
        return True

    def layouts(self) -> Candidate:
        """Find a viable whole projection, keeping earlier drafts for recovery."""
        try:
            operands = prepare(self.char)
        except SEARCH_ERRORS as exc:
            self.history.append(dict(mode="p0", error=str(exc)))
            operands = []
        modes = ("p0", *LAYOUTS) if operands else LAYOUTS
        selected = None
        for mode in modes:
            if self.strategy == "fast" and selected is not None:
                break
            # Try full component keys only if no draft has ink for every slot.
            if mode == "component" and any(not has_empty_outline(d) for d in self.drafts):
                continue
            try:
                candidate = self._solve(mode, operands)
            except SEARCH_ERRORS as exc:
                self.history.append(dict(mode=mode, error=str(exc)))
                if selected is None and mode == modes[-1]:
                    raise
                continue
            if not self._record(mode, candidate, operands):
                continue
            passed = candidate[2]["passed"]
            if selected is None or passed:
                selected = candidate
            if passed:
                if mode == "component" and seam_review.weak_span(candidate[0]):
                    self.history[-1]["weak_span"] = True
                    continue
                break
        if selected is None:
            raise ValueError("No viable projection")
        return selected

    def recover(self, selected: Candidate) -> Candidate:
        """Use more expensive searches only while the assignment is unresolved."""
        current = final_recovery(self.char, *selected)
        if self.strategy != "fast" and not current[2]["passed"]:
            current = self._wide() or current
        if self.strategy == "deep" and not current[2]["passed"]:
            current = self._regions(current[2]) or current
        if current[2]["passed"]:
            return current
        if self.drafts:
            current = min(self.drafts, key=review_rank)
        return self._anchors(current) if self.strategy == "deep" else current

    def _wide(self) -> Candidate | None:
        library = active_library()
        seen = set()
        for trial in self.retries:
            key = tuple(p.wkb for p in trial[0][0])
            if key in seen:
                continue
            seen.add(key)
            other = final_recovery(self.char, *trial, peers=library.banks)
            if other[2].get("partial_crossing"):
                self.drafts.append(other)
            if other[2]["passed"]:
                return other

        # A second, complementary sample can disambiguate a broad spatial failure.
        if not (self.sampled and library.outline and library.banks):
            return None
        if not any(t["mode"] == "spatial" and len(t.get("failed", ())) >= 3 for t in self.history):
            return None
        try:
            trial = self._solve("spatial-spread")
        except SEARCH_ERRORS as exc:
            self.history.append(dict(mode="spatial-spread", error=str(exc)))
            return None
        trial[2]["retrieval"] = "spatial"
        self.history.append(
            dict(mode="spatial-spread", failed=sorted(failures(trial[2]["checks"])))
        )
        other = final_recovery(self.char, *trial, peers=library.banks)
        return other if other[2]["passed"] else None

    def _regions(self, gate) -> Candidate | None:
        library = active_library()
        if not (library.outline and library.banks):
            return None
        alternative = (
            spatial_recovery(self.char, self.drafts)
            or projection_retry(self.char, gate, self.retries)
            or face_retry(self.char, self.retries)
            or overlap_retry(self.char, self.retries)
            or bridge_retry(self.char, gate)
        )
        if alternative:
            return alternative
        token = lookup.set("order")
        try:
            incomplete = all(map(has_empty_outline, self.drafts))
            proposal = search_regions(self.char, gate, keep_draft=incomplete)
        finally:
            lookup.reset(token)
        if proposal and proposal[2]["passed"]:
            return proposal
        if proposal:
            self.drafts.append(proposal)
        if incomplete:
            # Only when all ordinary layouts have a blank slot. Respect an
            # explicit detached partition before searching the entire outline.
            try:
                alternative = detached_retry(self.char) or native_retry(self.char)
            except SEARCH_ERRORS as exc:
                self.history.append(dict(mode="native", error=str(exc)))
            else:
                if alternative:
                    if alternative[2]["passed"]:
                        return alternative
                    self.drafts.append(alternative)
        return None

    def _anchors(self, current: Candidate) -> Candidate:
        result, _, gate = current
        try:
            anchored = anchored_retry(self.char, result[6], failures(gate["checks"]))
        except SEARCH_ERRORS as exc:
            self.history.append(dict(mode="anchored", error=str(exc)))
            return current
        if anchored:
            failed = sorted(failures(anchored[2]["checks"]))
            self.history.append(dict(mode="anchored", failed=failed))
            if prefer_anchored(current, anchored):
                return anchored
        return current
