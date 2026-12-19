"""Retry by ordered, quantized skeleton strokes without matching component labels."""

from collections import defaultdict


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


class SequenceIndex:
    def __init__(self, catalog, sources):
        self.profiles = {}
        for key in sources:
            for name, label, i in key:
                if (label, i) not in self.profiles:
                    self.profiles[label, i] = trace(
                        catalog["models"][label]["glyph"]["strokes"][i]
                    )
        self.index = defaultdict(list)
        for key, items in sources.items():
            self.index[self.encode(key)].extend(items)
        for pool in self.index.values():
            pool.sort()

    def encode(self, key):
        return tuple((name, self.profiles.get((label, i))) for name, label, i in key)

    def get(self, key, default=()):
        return self.index.get(self.encode(key), default)

    def __getitem__(self, key):
        return self.get(key)


def spatial_slot(models, char, start, operator, slot, component, length, count):
    glyph = models[char]["glyph"]
    if glyph.get("operator") != operator or start != (
        0 if slot == 0 else count - length
    ):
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
                slots[i].extend(range(pos, pos+count))
                pos += count
            for i, ids in enumerate(slots):
                if not ids or len(ids) != sizes[i]:
                    continue
                location = (children[i], op, i)
                self.targets[char, tuple(ids)] = location
                # A donor template is always a contiguous subsequence.
                if ids[-1]-ids[0]+1 == len(ids):
                    self.sources[char, ids[0], len(ids)] = location

    def conflicts(self, target, ids, donor, start):
        wanted = self.targets.get((target, tuple(ids)))
        if not wanted:
            return False
        actual = self.sources.get((donor, start, len(ids)))
        return bool(actual and actual[0] == wanted[0] and actual != wanted)
