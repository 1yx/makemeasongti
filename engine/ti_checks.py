"""Check endpoints on final Song outlines, independent of the generation guide."""

from shapely.geometry import Point


def endpoint_errors(line, region):
    if not line or len(line) < 2:
        return ["提画中线缺少起止点"]
    errors = []
    if line[-1][0] < line[0][0]:
        errors.append("起止方向颠倒")
    elif line[-1][0] == line[0][0]:
        errors.append("提画没有向右行进")
    if region is not None and not region.is_empty:
        for label, pt in (("绿点", line[0]), ("红点", line[-1])):
            gap = region.distance(Point(pt))
            if gap > 2:
                errors.append(
                    f"{label}在本笔轮廓外，距墨迹{gap:.1f}个字形单位，端点越界"
                )
    return errors


def apply_ti_checks(qa, strategies, lines, polys):
    issues = []
    for item in strategies:
        i = item["stroke"] - 1
        for error in endpoint_errors(lines[i], polys[i]):
            issues.append(dict(stroke=i + 1, rule="提画起止异常", detail=error))
    if not issues:
        return
    v = qa["verdict"]
    for key in ("blocking", "reasons"):
        if "ti_endpoints" not in v[key]:
            v[key].append("ti_endpoints")
    v["requires_review"] = True
    v["verdict"] = "needs_review"
    v["suspect_strokes"] = sorted(
        set(v["suspect_strokes"]) | {x["stroke"] for x in issues}
    )
    v["stroke_checks"].extend(issues)
