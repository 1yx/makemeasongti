import { shoulderAngles, shoulderVerdict } from "../geometry/shoulder.mjs";
export function shoulderChecks(paths, changes, atoms = []) {
  const checks = changes
    .filter((c) => c.kind === "shoulder")
    .map(({ strokes, seam }) => {
      const angles = shoulderAngles(
        strokes.map((i) => paths[i - 1]),
        seam,
      );
      if (!angles.pie || !angles.shu)
        return {
          strokes,
          seam,
          status: "insufficient",
          reason: "两笔没有共享完整切口",
        };
      const verdict = shoulderVerdict(angles);
      return {
        strokes,
        seam,
        ...verdict,
        status:
          verdict.status === "not_applicable" ? "insufficient" : verdict.status,
      };
    });
  // Missing mandatory seams cannot silently skip validation.
  atoms.forEach((a, i) => {
    if (
      a.feature !== "撇" ||
      atoms[i + 1]?.feature !== "竖" ||
      !a.path.some((s) => s === "亻" || s === "隹[0]")
    )
      return;
    if (!checks.some((c) => c.strokes[0] === i + 1 && c.strokes[1] === i + 2))
      checks.push({
        strokes: [i + 1, i + 2],
        status: "insufficient",
        reason: "未找到可验证的肩部共边",
      });
  });
  return checks;
}
