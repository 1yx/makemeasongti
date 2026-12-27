"""Cross-check a numbered disagreement against two independent sources.

No outlines, cut assignments or generation logs are used here. Compare
entire external movements before using either one as an order witness.
"""

import numpy as np

from songti.inspect.corroboration import conflicts
from songti.inspect.quad_audit import compare_lines, normalize


def larger_rail(row, prior):
    """Use the G-form extent for a long through-bar in a compressed hand.

    Require the two outside sources to agree on the bar's place, direction,
    height and number. No target medians are available to this calculation.
    """
    hand = row.get("axes")
    if not hand or not prior or len(prior) != len(hand):
        return row
    pen, book = normalize(hand), normalize(prior)
    pairs = compare_lines(hand, prior)
    changes = []
    result = list(hand)
    for j, (a, b, k, pair) in enumerate(zip(pen, book, row["code"], pairs)):
        if (
            k != "1"
            or pair["ref"] != j + 1
            or pair["cos"] < 0.97
            or min(a[-1, 0] - a[0, 0], b[-1, 0] - b[0, 0]) < 0.26
            or max(np.ptp(a[:, 1]), np.ptp(b[:, 1])) > 0.09
            or np.ptp(b[:, 0]) < 0.7
        ):
            continue
        if (
            np.ptp(b[:, 0]) <= 1.6 * np.ptp(a[:, 0])
            or b[0, 0] > a[0, 0] + 0.08
            or b[-1, 0] < a[-1, 0] - 0.08
            or abs(a[:, 1].mean() - b[:, 1].mean()) > 0.08
        ):
            continue
        full = np.vstack(hand)
        lo, hi = full.min(0), full.max(0)
        # Keep the CJK em frame and the observed order. Only a longer
        # independently drawn bar is transferred, never a clipped one.
        result[j] = (b * (hi - lo) + (lo + hi) / 2).round(2).tolist()
        changes.append(
            dict(
                number=j + 1,
                hand_width=round(float(np.ptp(a[:, 0])), 4),
                g_width=round(float(np.ptp(b[:, 0])), 4),
                match=pair,
            )
        )
    return dict(row, axes=result, through_bars=changes) if changes else row


def cos(a, b):
    x = a[-1] - a[0]
    y = b[-1] - b[0]
    return float(x @ y / max(1.0e-10, np.linalg.norm(x) * np.linalg.norm(y)))


def consistent(pairs, n):
    return len(pairs) == n and all(
        p["ref"] == p["stroke"] == i
        and p["forward"] < p["reverse"]
        and p["forward"] <= 0.22
        and p["cos"] >= 0.4
        for i, p in enumerate(pairs, 1)
    )


def unpaired_insertion(shot, teaching, axes, canonical, code):
    """One unmatched pen in a longer external sequence attracted a pen.

    Names of the two unassigned slots must exchange at exactly one index.
    Check that the uncovered comparison is forward at the correct place
    and backwards at the place claimed by the original warning. The rest
    of the mapping (including any other reversals) must be identical.
    """
    n = len(code)
    if (
        len(teaching) != n + 1
        or len(axes) != n
        or shot["ref_count"] != n + 1
        or shot.get("kai_patch_mismatch")
        or len(shot["pairs"]) != n
        or not consistent(canonical, n)
    ):
        return
    outer = compare_lines(axes, teaching)
    left = shot["pairs"]
    changes = [i for i, (p, q) in enumerate(zip(left, outer)) if p["ref"] != q["ref"]]
    if len(changes) != 1:
        return
    j = changes[0]
    extra = left[j]["ref"]
    expected = outer[j]["ref"]
    if not extra or not expected:
        return
    pool = set(range(1, n + 2))
    if pool - {p["ref"] for p in outer} != {extra} or pool - {p["ref"] for p in left} != {expected}:
        return
    claimed = conflicts(left, n, n + 1)
    compare = conflicts(outer, n, n + 1)
    if claimed != compare | {("direction", j + 1, extra)}:
        return
    reference, old = normalize(axes), normalize(teaching)
    wrong = cos(reference[j], old[extra - 1])
    right = cos(reference[j], old[expected - 1])
    if (
        wrong >= 0
        or right < 0.55
        or outer[j]["forward"] >= outer[j]["reverse"]
        or canonical[j]["cos"] < 0.91
        or canonical[j]["forward"] > 0.15
    ):
        return
    return dict(
        kind="多一笔的外部字形使匹配落到空位",
        stroke=j + 1,
        differences=sorted(claimed),
        reference_only=extra,
        matched=expected,
        cosines=[round(wrong, 4), round(right, 4)],
        external_pairs=outer,
        standard_pairs=canonical,
    )


def shifted_pair(shot, teaching, axes, canonical, code, medians, regional, recording):
    """Two unlike writing styles sometimes exchange horizontal placements.

    Require *four* independently sourced layouts. In both G sources the
    two centers have the opposite horizontal order from the two teaching
    styles. All four and the output must agree about which is on top.
    A true movement reversal, transposition or diagonal displacement of
    both positions is not explained by this comparison.
    """
    n = len(code)
    references = [axes, regional, teaching, recording]
    if (
        not n
        or any(not a or len(a) != n for a in references)
        or shot.get("kai_patch_mismatch")
        or len(shot["pairs"]) != n
        or shot.get("ref_count") != n
        or not consistent(canonical, n)
    ):
        return
    original = conflicts(shot["pairs"], n, n)
    exchanged = sorted((i, j) for kind, i, j in original if kind == "order")
    if len(exchanged) != 2 or exchanged[0] != exchanged[1][::-1]:
        return
    first, second = exchanged[0]
    if any((a, b) not in exchanged for _, a, b in original):
        return
    i, j = first - 1, second - 1
    second_hand = compare_lines(medians, regional)
    if not consistent(second_hand, n):
        return
    centers = []
    normalized = [normalize(v) for v in references + [medians]]
    for seq in normalized:
        diff = seq[i].mean(0) - seq[j].mean(0)
        if diff[1] < 0.045 or abs(diff[0]) < 0.018:
            return
        centers.append(diff)
    if not all(v[0] * centers[0][0] > 0 for v in (centers[1], centers[4])) or not all(
        v[0] * centers[0][0] < 0 for v in centers[2:4]
    ):
        return
    # Reproduce direction at every *specific numbered pair*, irrespective
    # of differing nearest-neighbour assignments in the two old drawings.
    angles = []
    for a, b in exchanged:
        for primary in normalized[:2]:
            for other in normalized[2:4]:
                good = cos(primary[a - 1], other[a - 1])
                crossed = cos(primary[a - 1], other[b - 1])
                if good < 0.85:
                    return
                opposed = ("direction", a, b) in original
                if (opposed and crossed > -0.55) or (not opposed and crossed < 0.55):
                    return
                angles.append([a, b, round(good, 3), round(crossed, 3)])
    return dict(
        kind="四套外字笔位上下同序且左右错位",
        differences=sorted(original),
        strokes=[first, second],
        standard_pairs=canonical,
        regional_pairs=second_hand,
        offsets=[d.round(4).tolist() for d in centers],
        directions=angles,
    )
