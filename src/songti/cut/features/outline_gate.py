"""Compare a cut against the leave-one-character-out atlas distribution."""

import atexit
import json
import subprocess
from collections import defaultdict

import numpy as np
from shapely.errors import GEOSException
from shapely.geometry import LineString

from songti.cut.features import (
    compound_geometry,
    contour_model,
    corner_profile,
    exposed_edges,
    pie_rules,
    segment_checks,
    width_transition,
)
from songti.cut.features.contour_model import contour_form, diagram, fit, register, resample, score
from songti.cut.features.stroke_summary import svg_path, visible
from songti.cut.features.subclass_match import frame_heads, native_stem
from songti.cut.joins import covered_spurs
from songti.cut.joins.joint_seam import frame_bridge
from songti.cut.joins.topology import shoulder_anchor
from songti.files import JS
from songti.geometry import parse, shape


def exposed_frame_head(stem, pie, fold, ink):
    """Only a true crossing and a visible native serif can disprove donor coverage."""
    from songti.cut.joins.seam_review import through

    if ink is None or not through(stem, pie):
        return False
    top = max(stem.exterior.coords, key=lambda p: p[1])
    # A diagonal can cover part of the slanted seam. The two endpoints
    # must still be pinned to the upper and lower rails of the fold.
    levels = width_transition.band(fold, 0)
    pts = list(stem.simplify(0.05).exterior.coords)
    # Where the sweep hides the entire gap to the fold, the visible
    # shoulder can start slightly above it and continue below both rails.
    if not levels:
        return False
    lo, hi = levels
    start = min((x for x, y in fold.exterior.coords if y == hi), default=None)
    hidden = (
        start is not None
        and start > stem.bounds[2]
        and fold.disjoint(stem)
        and fold.touches(pie)
        and pie.buffer(0.01).covers(LineString([(stem.bounds[2], hi), (start, hi)]))
        and any(
            hi <= max(a[1], b[1]) <= hi + 5
            and min(a[1], b[1]) <= lo
            and abs(a[0] - b[0]) < 12
            and max(a[0], b[0]) == stem.bounds[2]
            and pie.covers(LineString([a, b]))
            for a, b in zip(pts, pts[1:])
        )
    )
    if not hidden and not any(
        abs(max(a[1], b[1]) - levels[1]) < 0.1
        and abs(min(a[1], b[1]) - levels[0]) < 0.1
        and abs(a[0] - b[0]) < 20
        and (
            fold.boundary.intersection(LineString([a, b])).length > 1
            or (
                pie.covers(LineString([a, b]))
                and fold.touches(pie)
                and not fold.intersects(stem)
                and max(a[1], b[1]) == max(pts, key=lambda p: p[0])[1]
            )
        )
        for a, b in zip(pts, pts[1:])
    ):
        return False
    for a, b in zip(stem.exterior.coords, list(stem.exterior.coords)[1:]):
        if b == top:
            a, b = b, a
        if a != top or b[0] <= a[0] or b[1] >= a[1]:
            continue
        edge = LineString([a, b])
        if edge.length >= 25 and ink.boundary.buffer(0.1).covers(edge):
            return True
    return False


class OutlineGate:
    def __init__(self, path, excluded, donors=None):
        with np.load(path) as bank:
            meta = json.loads(bank["meta"].item())
            self.classes = meta["classes"]
            self.roles = meta["roles"]
            self.vectors = meta["vectors"]
            if (
                meta.get("version") not in (14, 15)
                or meta["excluded"] != excluded
                or (donors is not None and set(self.classes) != set(donors))
            ):
                raise ValueError("outline bank mismatch")
        self.model_tag = f"atlas-v{meta['version']}"
        self.records = [(np.asarray(p), *data) for p, *data in meta["records"]]
        self.labels = meta["labels"]
        self.ratios = {int(i): r for i, r in meta.get("ratios", {}).items()}
        self.edges = meta["edges"]
        self.profiles = meta.get("profiles", [])
        self.originals = meta.get("originals", {})
        self.hook_reserve = None
        if "human_hooks" in meta:
            self.hook_reserve = defaultdict(list)
            self.hook_cache = {}
            for source in ("human_hooks", "recursive_hooks"):
                for char, slot, features, path, _ in meta.get(source, ()):
                    self.hook_reserve[tuple(features)].append((char, slot, path))
        self.projections = {}
        self.members = defaultdict(list)
        self.span_peers = defaultdict(list)
        spans = set(meta.get("span_peers", ()))
        for j, (_, name, vec, _) in enumerate(self.labels):
            index = self.span_peers if j in spans else self.members
            index[name, tuple(vec)].append(j)
        self.models = {}
        self.worker = None

    def independent(self, k, name, vec):
        return tuple(j for j in self.members.get((name, tuple(vec)), ()) if self.labels[j][0] != k)

    def masked_references(self, k, name, vec):
        """Re-cut only complete, pinned examples of this exact form and serifs.

        Never impute an invisible end, mix subtypes or let projected records
        become donors. Keep their indices separate from the real atlas votes.
        """
        key = name, tuple(vec)
        if key not in self.projections:
            complete = (*vec[:3], "无", "无")
            ids = []
            for j in self.members.get((name, complete), ()):
                src = self.originals.get(str(j))
                if not src:
                    continue
                try:
                    full = shape(parse(src[0]))
                    poly, cuts = visible(
                        full, src[1], [x == "有" for x in vec[3:]], contour_form(name, vec[0])
                    )
                    record = register(poly, vec[0], vec, name, cuts)
                    edge = exposed_edges.measure(full, poly, cuts, vec)[0]
                except (ValueError, GEOSException):
                    continue
                ids.append(len(self.records))
                self.records.append(record)
                self.labels.append(self.labels[j])
                self.edges.append(edge)
            self.projections[key] = tuple(ids)
        return tuple(j for j in self.projections[key] if self.labels[j][0] != k)

    def model(self, ids, form):
        if ids not in self.models:
            self.models[ids] = fit([self.records[j] for j in ids], form)
        return self.models[ids]

    def reference_ids(self, k, name, vec):
        if (
            getattr(self, "model_tag", "") != "atlas-v15"
            and "有" in vec[3:]
            and getattr(self, "originals", None)
            and (name, tuple(vec)) not in self.members
        ):
            return self.masked_references(k, name, vec)
        return self.independent(k, name, vec)

    def nearest(self, ids, g):
        """Leave the target out before ranking distinct characters in this group."""
        x, y, X, Y = g.bounds
        if X <= x or Y <= y:
            return ids
        ratio = (X - x) / (Y - y)
        ratios = getattr(self, "ratios", {})
        ranked = sorted(
            ids, key=lambda j: abs(np.log(ratios[j] / ratio)) if j in ratios else float("inf")
        )
        unique = {}
        for j in ranked:
            unique.setdefault(self.labels[j][0], j)
            if len(unique) == 5:
                break
        return tuple(sorted(unique.values()))

    @staticmethod
    def proportions(record):
        """Low-order boundary moments distinguish long arms from tall bends.

        Use the registered visible contour. No local residuals or pass/fail
        decisions participate in ranking the alternate reference group.
        """
        points = resample(record[0])
        normalized = (points - points.min(0)) / np.maximum(np.ptp(points, axis=0), 1e-6)
        return np.r_[normalized.mean(0), np.cov(normalized.T).ravel()]

    def span_references(self, ids, g, record):
        x, y, X, Y = g.bounds
        ratio = (X - x) / (Y - y)
        target = self.proportions(record)
        cache = self.__dict__.setdefault("moments", {})

        def distance(j):
            if j not in cache:
                cache[j] = self.proportions(self.records[j])
            # Outer extent has already selected the primary cohort. A
            # shortened arm can bias the aspect ratio, so here it breaks ties.
            return np.linalg.norm(cache[j] - target), abs(np.log(self.ratios[j] / ratio))

        unique = {}
        for j in sorted((i for i in ids if i in self.ratios), key=distance):
            unique.setdefault(self.labels[j][0], j)
            if len(unique) == 5:
                break
        return tuple(sorted(unique.values()))

    def preview(self, k, name, vec):
        return diagram(self.model(self.reference_ids(k, name, vec), vec[0]))

    def confirm_corners(self, k, name, row, g, line, ink, neighbors):
        """Second pass only after all normal attempts and ownership repairs."""
        vec = row.get("features")
        if (
            row.get("segment_error")
            or not self.profiles
            or not row.get("reason")
            or not vec
            or vec[0]
            not in {
                "齐横",
                "垂竖",
                "常规横钩",
                "垂竖提",
                "常规撇折",
                "横弧撇",
                "常规弯钩",
                "常规横斜钩",
                "常规竖弯钩",
                "横折垂弯钩",
                "齐横直折",
                "齐横弧折",
                "垂竖折弯钩",
            }
        ):
            return
        ids = self.independent(k, name, vec)
        if (
            getattr(self, "model_tag", "") != "atlas-v15"
            and not ids
            and vec == ["垂竖折弯钩", "无", "有", "无", "无"]
        ):
            ids = self.independent(k, name, vec[:3] + ["有", "无"])
        ids = self.nearest(ids, g)
        if len(ids) < 2:
            return
        try:
            body = visible(g, line, [v == "有" for v in vec[3:]], vec[0])[0]
            proof = corner_profile.evidence(
                row, body, g, ink, [self.profiles[j] for j in ids], neighbors
            )
        except (ValueError, GEOSException):
            return
        if proof:
            row.update(reason="", corner_check=proof)
            if not row["samples"]:
                row.update(
                    samples=len(ids),
                    references=[[self.labels[j][0], self.labels[j][3]] for j in ids],
                    projected_from=self.labels[ids[0]][2],
                )

    def hook_model(self, k, vec, poly, available):
        """Cut candidates only. The final path audit uses compare() directly."""

        def prepare(items):
            refs = []
            for char, slot, path in items:
                if char == k or not path:
                    continue
                key = path, vec[1]
                if key not in self.hook_cache:
                    self.hook_cache[key] = contour_model.hook_reference(
                        shape(parse(path)), vec[1] == "无"
                    )
                entry = self.hook_cache[key]
                if entry is not None:
                    refs.append((char, slot, entry))
            return refs

        primary = prepare(
            (self.labels[j][0], self.labels[j][3], self.originals[str(j)][0])
            for j in available
            if str(j) in self.originals
        )
        return contour_model.hook_selection(
            k, poly, primary, lambda: prepare(self.hook_reserve.get(tuple(vec), ()))
        )

    def compare_candidates(
        self, k, name, vec, g, line, neighbors=None, ink=None, flat=(False, False)
    ):
        # A seam is not evidence that the entire serif disappeared.
        hidden = [i for i in (1, 2) if vec[i + 2] == "有" and not flat[i - 1]]
        opts = {} if neighbors is None else {"neighbors": neighbors}
        if ink is not None:
            opts["ink"] = ink
        if (
            name == "竖折折钩"
            and list(vec[3:]) == ["无", "无"]
            and getattr(self, "hook_reserve", None) is not None
        ):
            opts["cut_hook"] = True
        initial = self.compare(k, name, vec, g, line, **opts)
        if (
            name == "竖提"
            and 1 in hidden
            and (
                vec[1] == "弧"
                and segment_checks.exposed_cap(g, neighbors, ink)
                or vec[1] == "直"
                and segment_checks.straight_cap(g, neighbors)
            )
        ):
            initial["exposed_head"] = True
            hidden.remove(1)
        if "头部右伸" in initial.get("ends", {}):
            hidden = [i for i in hidden if i != 1]
        choices = [vec]
        if hidden:
            for n, v in self.members:
                if (
                    n == name
                    and list(v) != list(vec)
                    and all(v[i] == vec[i] for i in range(5) if i not in hidden)
                ):
                    choices.append(list(v))
        rows = [initial] + [self.compare(k, name, v, g, line, **opts) for v in choices[1:]]
        best = min(
            rows,
            key=lambda r: (
                bool(r["reason"]),
                r["samples"] < 2,
                # A better shaft score cannot identify a fully hidden serif.
                r is not initial and not r["reason"],
                r.get("local", float("inf")),
                r.get("whole", float("inf")),
            ),
        )
        if hidden:
            best["unobservable"] = ["头部衬线" if i == 1 else "尾部衬线" for i in hidden]
            best["inferred"] = vec
            best["candidates"] = [
                dict(features=r["features"], samples=r["samples"], reason=r["reason"]) for r in rows
            ]
        return best

    def compare(
        self,
        k,
        name,
        vec,
        g,
        line,
        neighbors=None,
        ink=None,
        contacts=None,
        *,
        cut_hook=False,
        check_transition=True,
    ):
        crossings = None
        if name == "竖" and vec[0] == "变宽垂竖" and check_transition:
            crossings = width_transition.evidence(g, neighbors if contacts is None else contacts)
            if not crossings:
                return dict(
                    samples=0,
                    features=vec,
                    references=[],
                    model=getattr(self, "model_tag", "atlas-v14"),
                    reason="变宽竖交叉区不连续",
                )
        if name == "竖" and vec[0] == "变宽垂竖":
            if len(self.independent(k, name, vec)) < 2:
                body = ["垂竖", *vec[1:]]
                result = self.compare(k, name, body, g, line, neighbors, ink, contacts)
                result.update(features=vec, body_class=body)
                if crossings:
                    result["width_transitions"] = crossings
                return result
        available = self.reference_ids(k, name, vec)
        ids = self.nearest(available, g)
        masked = bool(ids) and (name, tuple(vec)) not in self.members
        refs = [[self.labels[j][0], self.labels[j][3]] for j in ids]
        row = dict(
            samples=len(ids),
            features=vec,
            references=refs,
            model=getattr(self, "model_tag", "atlas-v14"),
            available=len(available),
            fewer_than_five=len(ids) < 5,
        )
        if crossings:
            row["width_transitions"] = crossings
        if masked:
            row["projected_from"] = list(vec[:3]) + ["无", "无"]
        # A foreign horizontal bar must not disappear into a trimmed tail.
        # Compare the full terminal span with the descending arm before cutting.
        if name == "横折" and vec[4] == "有":
            x, y, X, Y = g.bounds
            h = Y - y

            def width(t):
                section = g.intersection(LineString([(x - 1, y + t * h), (X + 1, y + t * h)]))
                return section.length

            shaft = np.median([width(f) for f in (0.28, 0.35, 0.42)])
            if shaft > 0 and max(width(f) for f in (0.015, 0.04, 0.07)) > shaft * 1.8:
                return dict(row, reason="横折末端异常展宽")
        flags = tuple(v == "有" for v in vec[3:])
        try:
            try:
                poly, cuts = visible(g, line, flags, contour_form(name, vec[0]))
            except ValueError as error:
                if str(error) != "cannot isolate covered end" or vec[0] not in ("长撇", "常规提"):
                    raise
                from songti.cut.regions.native_regions import diagonal_axis

                poly, cuts = visible(g, diagonal_axis(g, name), flags, vec[0])
                row["axis"] = "native"
            adjacent = neighbors if contacts is None else contacts
            if name in ("横折弯钩", "竖弯钩", "撇折"):
                reversal = compound_geometry.reversed_turn(g)
                if reversal:
                    return dict(row, reason="笔缘短距折返", reversal=reversal, segment_error=True)
            if name in ("点", "平点"):
                spike = segment_checks.dot_seam_spike(g, adjacent)
                if spike:
                    return dict(row, reason="点画收笔接缝尖角", dot_tip=spike, segment_error=True)
            if (
                name in ("竖钩", "横折钩", "竖折折钩")
                and vec[0] != "类似横折"
                and vec[2] == "有"
                and not flags[1]
            ):
                hook = compound_geometry.hook_face(g, ink, adjacent)
                if hook:
                    row["hook_face"] = hook
                    if hook.get("error"):
                        return dict(row, reason=hook["error"], segment_error=True)
            if cuts:
                if adjacent and next(covered_spurs.repairs(g, poly, adjacent), None):
                    return dict(row, reason="覆盖接缝毛刺")
                row["visible_path"] = svg_path([np.asarray(poly.exterior.coords)])
                values, _ = exposed_edges.measure(g, poly, cuts, vec, neighbors)
                row["ends"] = values
                edges = getattr(self, "edges", None)
                limits = exposed_edges.fit([edges[j] for j in ids]) if edges else {}
                reason = exposed_edges.check(values, limits, vec)
                if masked and name == "撇" and flags[1]:
                    width = LineString(cuts[-1]).length
                    if values.get("尾部两侧外伸", 0) > max(2, 0.15 * width):
                        reason = "尾部两侧外伸异常"
                if masked and any(
                    g.intersection(q).area > 0.9 * max(g.area, q.area) for q in adjacent or ()
                ):
                    reason = "笔画区域重复"
                if reason:
                    return dict(row, reason=reason)
        except (ValueError, GEOSException) as error:
            return dict(row, reason="笔段或覆盖区无法可靠定位", location_error=str(error))
        if not ids and name == "平点" and vec == ["类似捺", "无", "有", "无", "无"]:
            alt = self.compare(k, "捺", ["常规捺", *vec[1:]], g, line, neighbors, ink, contacts)
            if not alt["reason"]:
                return dict(alt, features=vec, body_name="捺", body_class=alt["features"])
        if len(ids) < 2:
            # Display the visible part even if this class has no independent
            # references. The measurement alone cannot approve the stroke.
            if name == "撇":
                try:
                    row["unscored_pie"] = register(poly, vec[0], vec)[1]
                except (ValueError, GEOSException):
                    return dict(row, reason="笔段或覆盖区无法可靠定位")
            return dict(row, reason="缺少同类样本" if not ids else "仅有一笔独立样本")
        try:
            hook = self.hook_model(k, vec, poly, available) if cut_hook else None
            if hook is None:
                model = self.model(ids, vec[0])
            else:
                center, curves, refs, info = hook
                model = contour_model.hook_band(center, curves, info["weights"])
                row.update(references=refs, hook_selection=info)

        except (ValueError, GEOSException):
            return dict(row, reason="同类轮廓无法稳定对齐")
        try:
            try:
                if (
                    name == "撇"
                    and vec[0] in pie_rules.FORMS
                    and adjacent
                    and vec[1] == vec[3] == "无"
                ):
                    record = (
                        np.asarray(poly.exterior.coords),
                        pie_rules.measure(poly, vec, adjacent),
                    )
                else:
                    record = register(poly, vec[0], vec, name, cuts)
            except ValueError as missing:
                if name != "撇" or str(missing) != "missing end face" or not adjacent:
                    raise
                record = np.asarray(poly.exterior.coords), pie_rules.measure(poly, vec, adjacent)
            metrics = score(model, record, vec[0])
            if (
                name == "撇"
                and vec[0] in pie_rules.FORMS
                and adjacent
                and metrics["reason"] in ("左缘转角异常", "右缘转角异常")
            ):
                measured = pie_rules.measure(poly, vec, adjacent)
                metrics = pie_rules.score(model, (record[0], measured))
            if masked and name in ("横", "竖") and all(flags):
                # With both caps hidden only the two rails remain. Catch
                # notches even when arc averaging would smooth them out.
                axis = int(name == "竖")
                if vec[0] in ("齐横", "垂竖"):
                    offset = abs(record[0][:, 1 - axis])
                    if np.max(abs(offset - record[1][0] / 2)) > 3:
                        metrics["reason"] = "双端覆盖笔身偏离"
            if (
                name == "撇"
                and metrics["reason"] == "收笔切面异常"
                and pie_rules.seated_tail(poly, neighbors)
            ):
                metrics = pie_rules.score(model, record, seated=True)
                metrics["seated_tail"] = True
            if (
                name == "横折钩"
                and metrics["reason"] == "横头错位异常"
                and metrics["measurement"]["outliers"] == ["横头错位"]
            ):
                # A head seated flush against a native shaft has zero offset,
                # unlike the slanted entry of the unattached exemplars.
                f = metrics["measurement"]["features"]
                if f["横头错位"] == 0 and f["横段倾角"] == 0:
                    for other in adjacent or ():
                        seam = other.boundary.intersection(g.boundary)
                        if (
                            seam.geom_type == "LineString"
                            and not seam.is_empty
                            and seam.bounds[0] == seam.bounds[2] == g.bounds[0]
                            and abs(seam.length - f["横身粗细"]) < 0.01
                            and other.intersection(g).area < 0.001
                        ):
                            metrics.update(reason="", seated_head=True)
                            break
            # A different proportion can move the registered bend. Only
            # recheck contour residuals, never a seam, edge or feature fault.
            if metrics["reason"] in ("整体差异", "局部差异"):
                extra = getattr(self, "span_peers", {}).get((name, tuple(vec)), ())
                expanded = available + tuple(j for j in extra if self.labels[j][0] != k)
                alternate = extra or (name == "横斜钩" and len(available) > 5)
                nearby = self.span_references(expanded, g, record) if alternate else ()
                if len(nearby) == 5 and nearby != ids:
                    other = score(self.model(nearby, vec[0]), record, vec[0])
                    if not other["reason"] and cuts:
                        limits = exposed_edges.fit([self.edges[j] for j in nearby])
                        other["reason"] = exposed_edges.check(values, limits, vec)
                    if not other["reason"]:
                        row.update(
                            span_check=dict(initial=metrics["reason"], references=refs),
                            references=[[self.labels[j][0], self.labels[j][3]] for j in nearby],
                            available=len(expanded),
                            samples=len(nearby),
                            fewer_than_five=False,
                        )
                        metrics = other
            if metrics["reason"] == "笔身粗细异常":
                proof = native_stem(poly, ink, vec[0], model, record)
                if proof:
                    # Only normalize the width measurement. Score the complete
                    # unmodified contour again, including spikes and notches.
                    widths = list(record[1])
                    widths[-1] = model[2][-1]
                    points = record[0]
                    if vec[0] == "垂竖":
                        # Match a verified native width in the contour too.
                        # Never enlarge a dented shaft into the tolerance band.
                        shaft = points[(points[:, 1] > 24) & (points[:, 1] < 505)]
                        if np.all(
                            abs(abs(shaft[:, 0]) - record[1][-1] / 2) <= 0.04 * record[1][-1]
                        ):
                            points = points * [widths[-1] / record[1][-1], 1]
                    elif vec[0] == "横垂折":
                        # Inner corner is the origin. Preserve the horizontal
                        # arm and scale only the verified right-hand stem.
                        points = points.copy()
                        points[:, 0] = np.where(
                            points[:, 0] > 0,
                            points[:, 0] * widths[-1] / record[1][-1],
                            points[:, 0],
                        )
                    metrics = score(model, (points, widths, *record[2:]), vec[0])
                    metrics["widths"] = np.round(record[1], 2).tolist()
                    metrics["native_stem"] = proof
            return dict(row, **metrics)
        except (ValueError, GEOSException) as error:
            return dict(row, reason="笔段或覆盖区无法可靠定位", location_error=str(error))

    def close(self):
        if self.worker:
            try:
                self.worker.stdin.close()
            except BrokenPipeError:
                pass
            self.worker.wait()
            self.worker.stdout.close()
            self.worker = None
            atexit.unregister(self.close)

    def classify(self, seq, final):
        if self.worker is None:
            self.worker = subprocess.Popen(
                ["node", str(JS / "classify_cut.mjs")],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                text=True,
            )
            atexit.register(self.close)
        # Invalid strokes remain blocked. Their remaining ink can still
        # supply contact context for neighbours.
        paths = [
            svg_path(
                [
                    np.asarray(p.exterior.coords)
                    for p in getattr(g, "geoms", [g])
                    if p.geom_type == "Polygon" and not p.is_empty
                ]
            )
            or "M -10 -10 L -9 -10 L -9 -9 Z"
            for g in final
        ]
        try:
            print(
                json.dumps(dict(seq=[[s[0]] for s in seq], paths=paths, withEnds=True)),
                file=self.worker.stdin,
                flush=True,
            )
            response = json.loads(self.worker.stdout.readline())
        except (BrokenPipeError, json.JSONDecodeError):
            self.close()
            raise
        if "error" in response:
            raise ValueError(response["error"])
        return response["vectors"], response["flatEnds"]

    def check(self, k, seq, final, matches, guides, ink=None, *, joint=False):
        if not len(seq) == len(final) == len(guides) > 0:
            raise ValueError("incomplete cut")
        valid = [
            g.geom_type == "Polygon" and not g.is_empty and not g.interiors and g.is_valid
            for g in final
        ]
        lines = [np.asarray(guide).tolist() for guide in guides]
        vectors, flat = self.classify(seq, final)
        sources = {
            s: label for m in matches for s, label in zip(m["slots"], m.get("outline_classes", []))
        }
        names = [s[0] for s in seq]
        evidence, errors = segment_checks.check(names, vectors, final, lines, valid)
        protected = set(frame_heads(names, matches))
        result = []
        for i, ((name, *_), vec, g, line) in enumerate(
            zip(seq, vectors, final, lines, strict=True), 1
        ):
            source = sources.get(i)
            if source and vec:
                expected = source.split(" · ")
                drift = [j for j, (a, b) in enumerate(zip(expected, vec)) if a != b]
            else:
                drift = []
            cap = (
                shoulder_anchor(names, final, i - 1)
                if valid[i - 1] and ((i > 1 and names[i - 2] == "撇") or name == "竖弯钩")
                else None
            )
            if not valid[i - 1]:
                metrics = dict(reason="空笔、断裂或孔洞")
            elif not vec:
                metrics = dict(reason="轮廓分类证据不足")
            elif names[i - 1 : i + 1] == ["竖", "横折"] and frame_bridge(g, final[i]) is not None:
                metrics = dict(reason="框部接缝侵入竖头", features=vec)
            elif (
                i > 1
                and names[i - 2 : i + 1] == ["撇", "竖", "横折"]
                and valid[i - 2]
                and covered_spurs.inset_seam(final[i - 2], g)
            ):
                metrics = dict(reason="覆盖接缝毛刺", features=vec)
            elif cap is not None and g.bounds[3] > cap[1] + 0.1:
                metrics = dict(reason="竖头越过衬线顶端", features=vec)
            elif (
                i in protected
                and vec
                and any(j in drift for j in (0, 1, 3))
                and not (
                    joint
                    and drift in ([3], [1, 3])
                    and valid[i]
                    and valid[i - 2]
                    and exposed_frame_head(g, final[i - 2], final[i], ink)
                )
            ):
                metrics = dict(reason="穿撇竖头与迁移源不符", features=vec)
            elif i - 1 in errors:
                metrics = dict(reason=errors[i - 1], features=vec, segment_error=True)
            else:
                metrics = self.compare_candidates(
                    k,
                    name,
                    vec,
                    g,
                    line,
                    [p for j, p in enumerate(final, 1) if j != i and valid[j - 1]],
                    ink=ink,
                    flat=flat[i - 1],
                )
                if (
                    joint
                    and ink is not None
                    and name.startswith("横")
                    and vec[3] == "无"
                    and metrics["reason"] == "横头错位异常"
                    and metrics.get("measurement", {}).get("outliers") == ["横头错位"]
                ):
                    from songti.cut.joins.seam_review import intervals

                    levels = width_transition.band(g, 0)
                    for edge in intervals(g, ink):
                        x, y, X, Y = edge.bounds
                        if (
                            not levels
                            or len(edge.coords) != 2
                            or abs(x - g.bounds[0]) > 1
                            or abs(Y - levels[1]) > 1
                            or not levels[0] < y < Y - 3
                            or X - x < 3
                            or X - x > levels[1] - levels[0]
                            or not any(
                                p.boundary.buffer(0.3).covers(edge)
                                for j, p in enumerate(final, 1)
                                if j != i and valid[j - 1]
                            )
                        ):
                            continue
                        covered = [*vec[:3], "有", vec[4]]
                        alt = self.compare(
                            k,
                            name,
                            covered,
                            g,
                            line,
                            [p for j, p in enumerate(final, 1) if j != i and valid[j - 1]],
                            ink,
                        )
                        if not alt["reason"] and alt["samples"] >= 2:
                            metrics = dict(alt, clipped_head=True)
                            drift = (
                                [
                                    j
                                    for j, (a, b) in enumerate(zip(source.split(" · "), covered))
                                    if a != b
                                ]
                                if source
                                else []
                            )
                        break
                vec = metrics["features"]
                if (
                    name.startswith("竖")
                    and metrics["reason"]
                    and metrics["samples"] < 2
                    and not flat[i - 1][0]
                    and vec[3] == "无"
                ):
                    hint = segment_checks.head_hint(self, k, name, g, line)
                    if hint:
                        metrics["head_hint"] = hint
            if evidence[i - 1]:
                metrics["geometry"] = evidence[i - 1]
            if any(flat[i - 1]):
                metrics["flat_ends"] = flat[i - 1]
            result.append(
                dict(
                    stroke=i,
                    name=name,
                    subclass=" · ".join(vec) if vec else None,
                    source_class=source,
                    **(dict(class_drift=drift, measured=vectors[i - 1]) if drift else {}),
                    **metrics,
                )
            )
        return result
