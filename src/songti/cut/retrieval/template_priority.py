"""Source evidence orders already eligible direct component donors only."""

SOURCES = ("人工确认桥", "人工确认", "历史自动", "四象限", "递归四象限")


def edges(items):
    return {frozenset(map(tuple, pair)) for pair in items if len(pair) == 2}


def contains_bridge(record, strokes):
    """Require a saved seam on this version, internal to this stroke span."""

    # Straight cuts may preserve every bridge, including automatic ones.
    saved = edges(record["bridges"]) & edges(record.get("preserve_bridges", []))
    saved -= edges(record.get("automatic_bridges", []))
    if not saved or len(strokes) < 2:
        return False
    vertices = [{tuple(p) for _, _, _, nodes in stroke for p in nodes} for stroke in strokes]
    for i, stroke in enumerate(strokes):
        segments = edges(line for _, _, lines, _ in stroke for line in lines)
        for seam in segments & saved:
            # In a true crossing the other outline passes through both ends
            # without necessarily drawing the same segment.
            if len(seam) == 2 and any(
                seam <= points for j, points in enumerate(vertices) if i != j
            ):
                return True
    return False


def choose_component(ordered, members, length, risks, provenance):
    """Keep the existing direct-operand distance window and ownership veto."""
    safe = []
    for row in ordered:
        score, char, start = row
        if score > ordered[0][0] + 0.035:
            break
        if (char, start) in members and not risks(char, start, length):
            safe.append(row)
    if not safe:
        return None
    return min(safe, key=lambda r: (SOURCES.index(provenance(r[1], r[2], length)), r))
