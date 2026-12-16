import { pathToRings } from "./outline-median.mjs";
import { taperKind, hasStem } from "./ti-median.mjs";
export function outlineBounds(path) {
  const rings = pathToRings(path);
  const ring = rings.flat();
  let l = Infinity,
    b = l,
    r = -l,
    t = -l;
  for (const [x, y] of ring) {
    l = Math.min(l, x);
    b = Math.min(b, y);
    r = Math.max(r, x);
    t = Math.max(t, y);
  }
  if (!(l < r && b < t)) throw Error("empty path");
  const w = r - l,
    h = t - b;
  return [l, b, w, h].map((x) => Math.round(x * 100) / 100);
}
const fmt = (label, rule) => [label, rule];
export function classify(k, g, i, path, size = outlineBounds(path)) {
  const [n, c, j] = g.seq[i],
    [l, b, w, h] = size,
    ratio = w / h;
  const prev = g.seq[i - 1],
    next = g.seq[i + 1];
  if (n === "竖") {
    if (c === "口" && j === 0) {
      if (prev?.[1] === "丆" && prev?.[0] === "撇")
        return fmt(
          "石部口框左竖",
          "部件序列为丆接口，单独观察撇与左竖的接合。",
        );
      return fmt("口部左竖", "部件为口，第一笔。对照左上角斜切和底部收笔。");
    }
    if (c === "亻") return fmt("单人旁竖", "归属亻，起笔与撇相接。");
    if (["日", "目", "田", "冂"].includes(c) && !j)
      return fmt(c + "部左竖", "部件为" + c + "，第一笔。");
    if (["中", "申"].includes(c) && j > 0)
      return fmt(
        "中、申部穿心竖",
        "穿过字框的中竖。「中、申」在这套宋体中的末端并未收成针尖。",
      );
    if (c === "木" || c === "十")
      return fmt(
        "木、十部中竖",
        "木或十的中竖。请对比「中、申」的末端，两组都是实物轮廓。",
      );
    if (c === "艹") return fmt("草字头短竖", "归属艹，穿过上方横画。");
    if (c === "土" || c === "士")
      return fmt("土、士部中竖", "归属土或士，收笔与下横相接。");
    if (!j && next?.[0]?.startsWith("横折"))
      return fmt("其他框形左竖", "部件首笔为竖，后接横折类笔画。");
    return h >= 560
      ? fmt("其他长竖", "轮廓高度 ≥ 560 字形单位。")
      : h < 240
        ? fmt("其他短竖", "轮廓高度 < 240 字形单位。")
        : fmt("其他中竖", "轮廓高度在 240 至 560 字形单位之间。");
  }
  if (n === "竖钩") {
    if (next?.[1] === "扌" || c === "扌")
      return fmt("提手旁竖钩", "与扌的提相邻或归属扌。");
    if (
      [
        "于",
        "丁",
        "了",
        "小",
        "水",
        "手",
        "才",
        "事",
        "永",
        "寸",
        "求",
        "乎",
        "承",
        "东",
        "示",
        "赤",
        "可",
        "子",
      ].includes(k)
    )
      return fmt("独体竖钩", "独立用字中的竖钩，结合整字位置试分。");
    if (c === "刂") return fmt("立刀旁竖钩", "归属刂。");
    if (["小", "了", "丁", "寸"].includes(c))
      return fmt(c + "部竖钩", "归属" + c + "部件。");
    return fmt(
      h > 485 ? "其他长竖钩" : "其他短竖钩",
      "其余竖钩按高度 485 字形单位分组。",
    );
  }
  if (n === "提") {
    if (!path) return [null];
    const ring = pathToRings(path).sort((a, b) => b.length - a.length)[0];
    if (h > w * 1.35)
      return hasStem(ring, l, b, w, h)
        ? fmt("竖身提", "高宽比大于 1.35，具有竖身和左侧突出部。")
        : fmt("高窄提 · 待辨", "高宽比大于 1.35，未检出典型竖身。");
    return fmt("常规提", "高宽比不超过 1.35。");
  }
  if (n === "横") {
    if (path && taperKind(path))
      return fmt("类似提", "复用现有渐细判据，沿主轴取 11 个截面。");
    if (c === "口" && j === 2)
      return fmt("口部底横", "口部第 3 笔，注意两端与竖画的接合。");
    if (["日", "目", "田"].includes(c))
      return fmt(
        j === { 日: 3, 目: 4, 田: 4 }[c] ? "框内底横" : "框内短横",
        "日、目或田部，按笔序位置分组。",
      );
    if (c === "木" || c === "十")
      return fmt("木、十部横", "与中竖相交的横画。");
    return fmt(
      w >= 500 ? "长横" : w < 230 ? "短横" : "中横",
      "其余横画按轮廓宽度 230、500 字形单位分组。",
    );
  }
  if (n === "撇") {
    if (c === "亻") return fmt("单人旁撇", "归属亻，与下一笔竖相接。");
    if (c === "木") return fmt("木部撇", "归属木。");
    if (["人", "八", "大"].includes(c))
      return fmt("人、八、大部撇", "归属人、八或大。");
    return fmt(
      h < 205
        ? "短撇"
        : ratio < 0.53
          ? "窄长撇"
          : ratio > 1.15
            ? "宽展撇"
            : "斜撇",
      "高度不足 205 为短撇，其余按宽高比 0.53、1.15 分组。",
    );
  }
  if (n === "点" || n === "平点") {
    if (c === "氵" || c === "冫") return fmt(c + "部点", "归属" + c + "。");
    if (["灬", "忄", "心", "宀", "讠"].includes(c))
      return fmt(c + "部点", "归属" + c + "。");
  }
  if (n === "横折" || n === "横折钩") {
    if (["口", "日", "目", "田", "冂", "月", "门"].includes(c))
      return fmt(c + "部" + n, "归属" + c + "，按部件对位。");
  }
  if (n === "捺" && ["木", "人", "大", "八"].includes(c))
    return fmt(c + "部捺", "归属" + c + "。");
  if (n === "横钩" && ["宀", "冖"].includes(c))
    return fmt(c + "部横钩", "归属" + c + "。");
  if (n === "竖弯钩" && c === "心")
    return fmt("心部弯钩", "归属心，观察弯曲段。");
  if (["竖折折", "横折折折", "横折折", "竖折撇"].includes(n))
    return fmt("稀有轮廓", "样本有限，暂不细分。");
  const [lo, hi] =
    n === "平撇" || n === "平捺" || n === "横钩"
      ? [2, 3.5]
      : n === "竖提" || n === "弯钩"
        ? [0.4, 0.7]
        : [0.78, 1.28];
  return fmt(
    (ratio < lo ? "纵长" : ratio > hi ? "宽展" : "均衡") + "型",
    "按实际外框宽高比试分。低于 " + lo + " 为纵长，高于 " + hi + " 为宽展。",
  );
}

// Only role-based classes can be inferred before the target has been cut.
// Probe both aspect extremes without ever reading a target reference path.
export function structuralClass(k, g, i) {
  const a = classify(k, g, i, null, [0, 0, 80, 800])[0];
  const b = classify(k, g, i, null, [0, 0, 800, 80])[0];
  return a === b ? a : null;
}
