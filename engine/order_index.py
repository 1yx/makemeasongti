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

    def size(c):
        g = models[c]["glyph"]
        if "strokes" in g:
            return len(g["strokes"])
        if "source" in g:
            return size(g["source"])
        return sum(size(t) for t in g["operandList"])

    return size(glyph["operandList"][slot]) == length
