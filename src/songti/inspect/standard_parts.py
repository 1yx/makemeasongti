"""Read the independent printed component codes and G-region structures.

Keep the actual alternative readings. No corrected character list is loaded:
a conflict may be supported only by a decomposition from another publication
and the printed codes of the corresponding regions. The motion of each stroke
still needs an independent geometric comparison in the witness pass.
"""


def support(code, record, first, second, composition, printed):
    """Only detached left/right or upper/lower structures with a known prefix.

    A radical number in Annex B may denote a family of glyph variants. Its
    printed outside count fixes the length of the prefix. The complete G
    sequence and either appendix must agree on that boundary. The outside
    strokes are used only for genuine suffixes, never interleaved frames.
    """
    if (
        not record
        or not record.get("confident")
        or not record.get("dual")
        or not first
        or len(composition) != 3
        or composition[0] not in ("⿰", "⿱")
        or len(printed) != len(code)
    ):
        return
    prefix = first["code"]
    tail = record["code"]
    n = record["count"]
    if not n or n != len(tail) or n + len(prefix) != len(code) or not code.startswith(prefix):
        return
    if prefix + tail == code:
        reason = "附录B部外笔序与独立部首笔序"
    elif (
        second
        and prefix + second["code"] == code
        and printed == prefix + tail
        and first.get("official")
        and second.get("official")
    ):
        reason = "大陆字形分解及两部件规范逐笔图"
    else:
        return
    return dict(
        kind=reason,
        composition=composition,
        first=first,
        second=second,
        outside={
            name: record[name]
            for name in (
                "serial",
                "page",
                "row",
                "column",
                "radical",
                "radical_no",
                "code",
                "count",
            )
        },
        annex_c=printed,
    )
