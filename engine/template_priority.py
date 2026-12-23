"""Source evidence orders already eligible direct component donors only."""

import json

SOURCES = ("人工确认桥", "人工确认", "历史自动", "四象限", "递归四象限")


def edges(items):
    return {frozenset(map(tuple, pair)) for pair in items if len(pair) == 2}


def contains_bridge(record, font, strokes):
    """Require a saved seam on this version, internal to this stroke span."""
    if not record.get("hash") or any(
        record.get(field) != font.get(field) for field in ("char", "font", "hash")
    ):
        return False
    # Straight cuts may preserve every bridge, including automatic ones.
    saved = edges(record["bridges"]) & edges(record.get("preserve_bridges", []))
    saved -= edges(record.get("automatic_bridges", []))
    if not saved or len(strokes) < 2:
        return False
    vertices = [
        {tuple(p) for _, _, _, nodes in stroke for p in nodes} for stroke in strokes
    ]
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


def explicit_confirmation(review):
    # Older batch exports also marked automatic records as confirmed.
    # Only a separate human decision bound to this exact revision upgrades them.
    proof = review.get("human_confirmation")
    return bool(isinstance(proof, dict) and review.get("confirmed") is True
                and review.get("glyph_sha256") and review.get("revision")
                and proof.get("glyph_sha256") == review["glyph_sha256"]
                and proof.get("revision") == review["revision"])


def source(data, char, path, kind, strokes):
    if kind == "recursive-quad":
        return "递归四象限"
    if kind == "quad":
        return "四象限"
    if kind != "human":
        raise ValueError("unknown template approval")
    # Admission already verified the product digest and review decision.
    if path.parent != data / "reviewed":
        return "人工确认"
    code = f"{ord(char):x}"
    review = json.loads((data / "reviews" / f"{code}.json").read_text())
    if review["decision"] != "reviewed_pass" and not explicit_confirmation(review):
        return "历史自动"
    bridge = data / "bridges" / f"wenjin-{code}.json"
    font = data / "font-inputs" / f"{code}.json"
    if len(strokes) > 1 and bridge.exists() and font.exists():
        if contains_bridge(
            json.loads(bridge.read_text()), json.loads(font.read_text()), strokes
        ):
            return "人工确认桥"
    return "人工确认"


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
