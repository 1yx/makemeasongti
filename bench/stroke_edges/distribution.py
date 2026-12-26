"""Character-held-out robust limits. Length is never a comparison feature."""

from bisect import bisect_left
from cmath import phase, rect
from collections import defaultdict
from math import degrees, floor, radians

MIN_CHARS = 20


class Series:
    def __init__(self, pairs):
        self.ordered = []
        self.by_char = defaultdict(list)
        for value, char in sorted(pairs):
            self.by_char[char].append(len(self.ordered))
            self.ordered.append(value)

    def quantile(self, char, q, origin=None):
        skip = self.by_char.get(char, ())
        size = len(self.ordered) - len(skip)
        if not size:
            raise ValueError("没有外字样本")
        start = 0
        if origin is not None:
            cut = bisect_left(self.ordered, (origin % 360) - 180)
            start = cut - bisect_left(skip, cut)

        def at(j):
            pos = (start + j) % size
            for ignored in skip:
                if ignored > pos:
                    break
                pos += 1
            val = self.ordered[pos]
            if origin is None:
                return val
            return (val - origin + 180) % 360 - 180

        rank = (size - 1) * q
        i = floor(rank)
        return at(i) + (rank - i) * (at(min(i + 1, size - 1)) - at(i))

    def fence(self, char, origin=None):
        q1 = self.quantile(char, 0.25, origin)
        q3 = self.quantile(char, 0.75, origin)
        spread = 3 * (q3 - q1)
        return q1 - spread, q3 + spread


class Limits:
    def __init__(self, records):
        self.vectors = defaultdict(complex)
        for c, x in records:
            self.vectors[c] += rect(1, radians(x["dir"]))
        self.vector = sum(self.vectors.values())
        self.directions = Series((x["dir"], c) for c, x in records)
        self.bows = Series((x["bow"], c) for c, x in records)
        self.curves = Series((x["bow"], c) for c, x in records if x["bow"] > 0)
        self.turns = Series((x["turn"], c) for c, x in records)

    def check(self, char, edge):
        refs = self.directions.by_char
        count = len(refs) - int(char in refs)
        if count < MIN_CHARS:
            return [count]
        m = edge
        # Put the branch cut opposite the reference population, never opposite
        # the tested edge (a reversed edge must not widen its own interval).
        center = degrees(phase(self.vector - self.vectors.get(char, 0j)))
        offset = (m["dir"] - center + 180) % 360 - 180
        lo, hi = self.directions.fence(char, center)
        bow = self.bows.fence(char)[1]
        positive = len(self.curves.by_char) - int(char in self.curves.by_char)
        if positive >= MIN_CHARS:
            bow = self.curves.fence(char)[1]
        if "arcCap" in edge:
            bow = edge["arcCap"]
        turn = self.turns.fence(char)[1]
        reasons = []
        if offset < lo - 0.01 or offset > hi + 0.01:
            reasons.append("方向")
        if m["bow"] > bow + 0.00001:
            reasons.append("弓高比")
        if m["turn"] > turn + 0.01:
            reasons.append("接点转角")
        target = (
            center + self.directions.quantile(char, 0.5, center) + 180
        ) % 360 - 180
        return [
            count,
            round(bow, 5),
            round(turn, 4),
            reasons,
            round(target, 3),
            positive,
        ]
