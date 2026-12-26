"""Generate local alternatives for visual comparison and isolated editing."""
from draft_shapes import OUT, BOOK, read, write, digest
from draft_shapes_plates import load_source
from draft_shapes_geometry import generate, shape, parse, LineString, PX


def scan():
    queue = read(OUT / "queue.json")
    labels = read(BOOK / "data/catalog.json")["characters"]
    found, axis = {}, {}
    for k, row in queue.items():
        if row["browser_modified"]:
            continue
        g = load_source(k, row)
        names = [v[0] for v in labels[k]["sequence"]]
        for no, (patch, alt) in enumerate(generate(g, names),1):
            p = OUT / f"comparisons/u{ord(k):x}-{no}.json"
            write(p, alt)
            found.setdefault(k, []).append(dict(
                file=str(p.relative_to(OUT)),glyph_sha256=digest(p.read_bytes()),
                source_glyph_sha256=row["source_glyph_sha256"],kind=patch.rule,
                strokes=[j+1 for j in patch.ids], measurements=patch.measures))
        for j,(s,m) in enumerate(zip(g["strokes"],g["medians"]),1):
            a = shape(parse(s))
            line = LineString(m)
            out = line.difference(a)
            if out.length > .08*PX:
                dist = max(a.distance(out.interpolate(t/50,normalized=True)) for t in range(51))
                axis.setdefault(k,[]).append([j,round(out.length/PX,3),round(dist/PX,3)])
    write(OUT / "alternatives.json", found)
    write(OUT / "axis-length.json", axis)


if __name__ == "__main__":
    scan()
