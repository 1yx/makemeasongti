"""Retry by ordered, quantized skeleton strokes without matching component labels."""

from bisect import bisect_left
from functools import lru_cache


def trace(stroke):
    x, y = stroke["start"]
    points = [(x, y)]
    for segment in stroke["curveList"]:
        cmd = segment["command"]
        v = segment["parameterList"]
        if cmd == "h":
            x += v[0]
        elif cmd == "v":
            y += v[0]
        elif cmd in ("z", "c"):
            x += v[-2]
            y += v[-1]
        elif cmd != "a":
            raise ValueError(cmd)
        points.append((x, y))
    return tuple((round(x / 5), round(y / 5)) for x, y in points)


class SpanIndex:
    """Index each possible starting stroke once, not every span at that start.

    In sorted suffix order, all starts matching a query form one contiguous
    range. Integer tokens allow the same index for labels, names and paths.
    Token zero is a gap and cannot appear in a query. Keep catalogue order
    separately because the generator breaks ties in that order.
    """

    def __init__(self, rows: dict[str, tuple]):
        self.rows = rows
        self._tokens = {}
        self._positions = []
        suffixes = []
        for char, row in rows.items():
            code = tuple(
                self._tokens.setdefault(s, len(self._tokens) + 1) if s is not None else 0
                for s in row
            )
            for start, symbol in enumerate(code):
                if symbol:
                    suffixes.append((code[start:], len(self._positions)))
                    self._positions.append((char, start))
        suffixes.sort()
        self._suffixes = suffixes
        self._search = lru_cache(maxsize=8192)(self._match)

    def _match(self, key: tuple) -> tuple:
        try:
            prefix = tuple(self._tokens[s] for s in key)
        except KeyError:
            return ()
        # The upper key sorts after every suffix beginning with this prefix.
        after = (*prefix, len(self._tokens) + 1)
        lo = bisect_left(self._suffixes, (prefix,))
        hi = bisect_left(self._suffixes, (after,), lo)
        indices = sorted(i for _, i in self._suffixes[lo:hi])
        return tuple(self._positions[i] for i in indices)

    def get(self, key: tuple, default=()):
        return (self._search(key) if key else ()) or default

    def __getitem__(self, key):
        return self.get(key)


class SequenceIndex:
    """Group equivalent motions across different component labels."""

    def __init__(self, catalog, rows):
        self.profiles = {}
        models = catalog["models"]
        for row in rows.values():
            for stroke in row:
                if stroke is None:
                    continue
                _, label, i = stroke
                if (label, i) not in self.profiles:
                    self.profiles[label, i] = trace(models[label]["glyph"]["strokes"][i])
        # Distinct labels can share a trajectory. Merge by (character, start)
        # independently of catalogue insertion order.
        self.index = SpanIndex({char: self.encode(rows[char]) for char in sorted(rows)})

    def encode(self, key):
        return tuple((s[0], self.profiles.get((s[1], s[2]))) if s else None for s in key)

    def get(self, key, default=()):
        return self.index.get(self.encode(key), default)


def spatial_slot(models, char, start, operator, slot, component, length, count):
    glyph = models[char]["glyph"]
    if glyph.get("operator") != operator or start != (0 if slot == 0 else count - length):
        return False

    return stroke_count(models, glyph["operandList"][slot]) == length


def stroke_count(models, component):
    g = models[component]["glyph"]
    if "strokes" in g:
        return len(g["strokes"])
    if "source" in g:
        return stroke_count(models, g["source"])
    return sum(stroke_count(models, t) for t in g["operandList"])


class OperandPositions:
    """Exclude opposite placements only for two complete, same-name operands."""

    def __init__(self, catalog):
        models = catalog["models"]
        self.targets = {}
        self.sources = {}
        for char, row in catalog["characters"].items():
            glyph = models[char]["glyph"]
            op = glyph.get("operator")
            if not op:
                continue
            children = glyph["operandList"]
            sizes = [stroke_count(models, child) for child in children]
            if sum(sizes) != row["count"]:
                continue
            order = glyph.get("order") or [{"index": i} for i in range(len(children))]
            slots = [[] for _ in children]
            pos = 0
            for item in order:
                i = item["index"]
                count = item.get("strokes") or sizes[i] - len(slots[i])
                slots[i].extend(range(pos, pos + count))
                pos += count
            for i, ids in enumerate(slots):
                if not ids or len(ids) != sizes[i]:
                    continue
                location = (children[i], op, i)
                self.targets[char, tuple(ids)] = location
                # A donor template is always a contiguous subsequence.
                if ids[-1] - ids[0] + 1 == len(ids):
                    self.sources[char, ids[0], len(ids)] = location

    def conflicts(self, target, ids, donor, start):
        wanted = self.targets.get((target, tuple(ids)))
        if not wanted:
            return False
        actual = self.sources.get((donor, start, len(ids)))
        return bool(actual and actual[0] == wanted[0] and actual != wanted)
