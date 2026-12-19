"""Re-cut archived variable stems for inspection without modifying signed sources."""
import json
import sys

from engine.outlines import parse, shape
from engine.width_transition import band, recover, stacked_seam


def normalized(names, paths, slots):
    original = [shape(parse(path)) for path in paths]
    parts = original.copy()
    for i, name in enumerate(names):
        if name != "竖":
            continue
        for j, other in enumerate(names):
            if i != j and other in ("竖", "撇"):
                pair = stacked_seam(parts[i], parts[j])
                if pair:
                    parts[i], parts[j] = pair
    for i, name in enumerate(names):
        if name not in ("横", "横折", "横折钩") or parts[i].geom_type != "Polygon":
            continue
        levels = band(parts[i], 0)
        for j in slots:
            if parts[j].geom_type != "Polygon" or not parts[i].intersects(parts[j]):
                continue
            pair = recover(parts[i], parts[j], levels)
            if pair and all(p.is_valid and not p.interiors for p in pair):
                parts[i], parts[j] = pair
    return {
        i: "M " + " L ".join("%.12g %.12g" % xy for xy in list(p.exterior.coords)[:-1]) + " Z"
        for i, p in enumerate(parts) if p is not original[i]
    }


if __name__ == "__main__":
    print(json.dumps({k: normalized(*args) for k, args in json.load(sys.stdin).items()}))
