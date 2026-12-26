"""Additional independent measurements on the published Song geometry.

Only serialized strokes, medians, font ink and outside references enter here.
Do not read a split, candidate rank, model label, repair log or QA status.
Keep all original findings. Resolve a conflict only with a second, recorded
measurement. A missing trajectory is not equivalent to a conflicting one.
"""

import base64
import zlib
from functools import lru_cache

import numpy as np

from songti.inspect.corroboration import conflicts, dot_change, trunk
from songti.inspect.independent import sources
from songti.inspect.kage_check import data as kage_data
from songti.inspect.kage_check import encoding
from songti.inspect.quad_audit import compare_lines
from songti.inspect.resources import root
from songti.inspect.resources import source as read
from songti.inspect.source_pairs import larger_rail


@lru_cache(maxsize=1)
def standards():
    keys = sources()[0]
    meta = read((root() / "visible-standard").with_suffix(".json"))
    if meta["errors"] or meta["characters"] != sum(bool(r["official"]) for r in keys.values()):
        raise ValueError("印刷逐笔表不全")
    marks = {}
    for f in (root() / "visible-standard").glob("*.json"):
        for k, v in read(f).items():
            if k in marks or len(v["marks"]) != len(keys[k]["official"]):
                raise ValueError("印刷逐笔表有重复或漏笔")
            marks[k] = (v["page"], v["marks"])
    if set(marks) != {k for k, v in keys.items() if v["official"]}:
        raise ValueError("规范字范围不完整")
    return marks, read("annex-c.json")["rows"]


@lru_cache(maxsize=1)
def outside_sources():
    return read("annex-b.json")["rows"], read("external/printed-components.json")


def describe(poly):
    x, y, a, b = poly.bounds
    c = poly.centroid
    return (c.x, -c.y, x, -b, a, -y)


def vector(line):
    return [round(float(b - a), 2) for a, b in zip(line[0], line[-1])]


@lru_cache(maxsize=24)
def page_masks(n):
    return read(root() / "visible-standard" / f"{n}.json")


def printed_axis(encoded, line):
    """The long axis of the *visible*, isolated red mark must itself go
    from the lower left to the upper right. This check has no access to
    the typeface of the cut or the generator's predicted stroke name.
    """
    raw = np.frombuffer(zlib.decompress(base64.b64decode(encoded)), np.uint8)
    v, u = np.where(np.unpackbits(raw).reshape(80, 80) > 0)
    if len(u) < 5:
        return
    values, axes = np.linalg.eigh(np.cov(np.vstack([u, -v])))
    x, y = axes[:, -1]
    dx, dy = vector(line)
    if x < 0:
        x, y = -x, -y
    if min(x, y, dx, dy) <= 0:
        return
    projection = (x * dx + y * dy) / np.hypot(dx, dy)
    ratio = values[1] / max(1.0e-8, values[0])
    if ratio > 2.25 and projection > 0.82:
        return dict(
            pixels=len(u),
            axis=[round(float(x), 3), round(float(y), 3)],
            elongation=round(float(ratio), 2),
            cos=round(float(projection), 3),
        )


def rising(kind, line, template, pair, number, printed=None):
    """A steep ti shares class 1 with horizontal strokes. Demand a second
    rising line with the same index, a similar angle and a forward match.
    An upgoing vertical, an ambiguous pair or a short backtrack cannot pass.
    """
    if (
        kind != "1"
        or pair.get("stroke") != number
        or pair.get("ref") != number
        or pair["cos"] <= 0.8
        or pair["reverse"] <= pair["forward"] + 0.005
        or (not printed and pair["forward"] > 0.20)
    ):
        return
    x, y = vector(line)
    a, b = vector(template)
    if min(x, y, a, b) <= 0:
        return
    return dict(
        kind="提的双向对照",
        stroke=number,
        song=[x, y],
        reference=[a, b],
        pair=pair,
        printed=printed,
    )


def kage_available(kg, code):
    return bool(
        kg.get("paired")
        and kg.get("order_consistent")
        and kg.get("classes") == code == kg.get("expected")
        and not kg.get("permuted")
        and not kg.get("reversed")
        and not kg.get("unclear")
        and len(kg.get("pairs", ())) == len(code)
        and all(
            p["stroke"] == i == p["ref"]
            and p["cos"] >= 0.4
            and p["forward"] <= 0.22
            and p["forward"] < p["reverse"]
            for i, p in enumerate(kg["pairs"], 1)
        )
    )


def empty_only(quad):
    m = quad["measurement"]
    return bool(
        not quad.get("reference")
        and not m.get("pairs")
        and not m.get("ref_count")
        and not m.get("kai_patch_mismatch")
        and len(quad["issues"]) == 1
        and quad["issues"][0].get("axis") == "order"
        and not quad["issues"][0].get("block")
        and not quad["issues"][0].get("strokes")
    )


@lru_cache(maxsize=1)
def calibrated():
    return read("external/kage/ordered.json")["rows"]


@lru_cache(maxsize=1)
def regional():
    return read("external/kage/ordered-regional.json")["rows"]


def grounded_component(row):
    """Is a different order actually demanded by a printed component?"""
    for change in row.get("trace", ()):
        entry = change.get("reading", {})
        order = entry.get("permutation", ())
        if "page" in entry and order and order != sorted(order):
            return True
    return False


def motion_source(kg, code, older, local):
    """Select by independent source authority before opening the Song paths.

    Full red-ink correspondences rank above isolated components. The
    original primitive order is preserved where it already satisfies
    the published sequence and the paper supplies no contrary evidence.
    """
    clean = kg.get("classes") == code == kg.get("expected")
    initial = len(older.get("axes", ())) == len(code) and older.get("code") == code
    available = len(local.get("axes", ())) == len(code) and local.get("code") == code
    if initial and older.get("page"):
        return older
    if available and ("page" in local.get("mapping", {}) or grounded_component(local)):
        return local
    if clean:
        return None
    if available:
        return local
    return older if initial else {}


@lru_cache(maxsize=1)
def slot_sources():
    return read("external/kage/component-motions.json")["rows"]


def forward_identity(pairs, n):
    return len(pairs) == n and all(
        p["stroke"] == i == p.get("ref")
        and p["cos"] >= 0.4
        and p["forward"] <= 0.22
        and p["forward"] < p["reverse"]
        for i, p in enumerate(pairs, 1)
    )


def corroborate_slot(frozen, code, medians, older, past, whole):
    """Check independently published readings in a fixed order.

    An unpaired KAGE font has no evidence of pen order. For a *paired*
    font, a claimed reversal or exchange has to recur at the same numbered
    pens in a direct comparison of the two external sources. A second
    drawing of the same movement may clarify its position. Two contradictory
    readings of the component order are insufficient in that case.
    """
    n = len(code)
    failed = []
    for key in ("primary", "secondary"):
        item = frozen.get(key, {})
        if item.get("code") != code or len(item.get("axes", ())) != n:
            continue
        if whole and not item.get("mapping", {}).get("page"):
            continue
        axes = item["axes"]
        if not any(row.get("template") for row in item.get("trace", ())):
            continue
        pairs = compare_lines(medians, axes)
        if not forward_identity(pairs, n):
            failed.append((axes, pairs))
            continue
        check = []
        for previous, claims in ([(older, past)] if older else []) + failed:
            if len(previous) != n or len(claims) != n:
                break
            match = compare_lines(axes, previous)
            old = conflicts(claims, n, n)
            if len(match) != n or conflicts(match, n, n) != old:
                break
            check.append(dict(conflicts=sorted(old), external_pairs=match))
        else:
            provenance = {k: v for k, v in item.items() if k != "axes"}
            provenance.update(reading=key, comparisons=check)
            return pairs, axes, provenance


@lru_cache(maxsize=1)
def observations():

    return read("external/printed/observed.json")


def confirm_sequence(frozen, code, medians, previous, past):
    """Keep all old cross-font order and direction disagreements.

    The independent interpretation is frozen *before* comparison and must
    cover every pen. The older font sometimes draws in component order.
    When it is available, reproduce exactly that disagreement using only
    the two outside readings. An extra swapped stroke is still a failure.
    """
    axes = frozen.get("axes")
    if (
        not axes
        or frozen.get("code") != code
        or len(axes) != len(code)
        or len(medians) != len(code)
    ):
        return
    n = len(code)
    pairs = compare_lines(medians, axes)
    if not forward_identity(pairs, n):
        return
    info = {k: v for k, v in frozen.items() if k != "axes"}
    if previous:
        if len(previous) != n or len(past) != n:
            return
        report = compare_lines(axes, previous)
        claimed = conflicts(past, n, n)
        reference_only = conflicts(report, n, n)
        if len(report) != n or claimed - reference_only:
            return
        # A difference solely between references can be an oblique dot
        # leaning the other way. No conflict on the submitted file can
        # disappear here. Verify its vertical sense in all three drawings.
        lean = []
        for tag, i, j in reference_only - claimed:
            if (
                tag != "direction"
                or not frozen.get("atlas")
                or past[i - 1].get("ref") != i
                or medians[i - 1][-1][1] >= medians[i - 1][0][1]
            ):
                return
            proof = dot_change(axes, previous, i, j, code, report[i - 1])
            if not proof:
                return
            lean.append(proof)
        info.update(external_pairs=report, conflicts=sorted(claimed), reference_dots=lean)
    return pairs, axes, info


@lru_cache(maxsize=1)
def atlas():

    return read("external/printed/annotated-3.json")


@lru_cache(maxsize=1)
def frame_corners():
    return read("external/printed/corners.json")


def regional_axes(k, kg, code):
    item = motion_source(kg, code, calibrated().get(k, {}), regional().get(k, {}))
    if item is None:
        return encoding(kage_data()[0][k])[1]
    if item:
        return item["axes"]


def external_motion(k, kg, g, code):
    item = motion_source(kg, code, calibrated().get(k, {}), regional().get(k, {}))
    previous = None
    past = []
    whole = False
    direct = None
    if item is None:
        if kage_available(kg, code):
            direct = kg["pairs"], None, {"rule": "字体原序与规范一致"}
            if k not in atlas():
                return direct
        previous = encoding(kage_data()[0][k])[1]
        past = kg.get("pairs", [])
    elif item:
        previous = item["axes"]
        past = compare_lines(g["medians"], previous)
        if forward_identity(past, len(code)):
            direct = past, previous, {t: v for t, v in item.items() if t != "axes"}
        whole = bool(item.get("page") or item.get("mapping", {}).get("page"))
    # Bind the external reference before comparing it to the candidate.
    sheet = larger_rail(atlas().get(k, {}), previous)
    if sheet and (confirmed := confirm_sequence(sheet, code, g["medians"], previous, past)):
        return confirmed
    if direct:
        return direct
    observed = frame_corners().get(k) or observations().get(k, {})
    if observed.get("axes"):
        result = confirm_sequence(observed, code, g["medians"], previous, past)
        if result:
            return result
    return corroborate_slot(slot_sources().get(k, {}), code, g["medians"], previous, past, whole)


def caption(key, alignment):
    if alignment.get("atlas"):
        return "外部逐笔标注/" + alignment["atlas"]
    if alignment.get("url"):
        return "逐帧红墨/" + alignment["url"]
    if "reading" in alignment:
        return "部件逐笔对照/" + key
    return "GlyphWiki/" + key


def vertical_hook(line, match):
    """Judge the descent before the hook independently of the total span."""
    if not match or match["ref"] != match["stroke"]:
        return
    a = np.asarray(line)
    bottom = a[:, 1].argmin()
    if not 0 < bottom < len(line) - 1:
        return
    height = a[0, 1] - a[bottom, 1]
    lo = a[bottom, 1]
    if height < 65 or a[-1, 1] - lo < 10 or a[0, 0] - a[-1, 0] < 65:
        return
    middle = trunk(line)
    if (
        middle is None
        or match.get("cos", 0) <= 0.4
        or match.get("forward", 1) >= match.get("reverse", 0)
    ):
        return
    reach = a[0, 1] - middle[-1, 1]
    if (
        reach >= 0.40 * height
        and np.ptp(middle[:, 0]) < 0.12 * height
        and np.max(np.diff(a[bottom:, 0])) < 3
        and np.min(np.diff(a[bottom:, 1])) >= -3
    ):
        return dict(
            kind="竖钩主段及出钩方向",
            stroke=match["stroke"],
            descent=round(float(reach), 1),
            tip=vector(a[bottom:]),
            ref=match["ref"],
        )
