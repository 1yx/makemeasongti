// hanzi-chai 骨架展开：IDS 矩形粗定位，生成逐笔近似位置。
import { bounds, fit } from "./shared.mjs";

function vectorPoints(stroke) {
  let p = [...stroke.start],
    out = [p];
  for (const { command, parameterList: v } of stroke.curveList) {
    if (command === "h" || command === "v") {
      p = [
        p[0] + (command === "h" ? v[0] : 0),
        p[1] + (command === "v" ? v[0] : 0),
      ];
      out.push(p);
    } else if (command === "c" || command === "z") {
      const [x, y] = p;
      for (let i = 1; i <= 16; i++) {
        const t = i / 16,
          u = 1 - t;
        out.push([
          x + 3 * u * u * t * v[0] + 3 * u * t * t * v[2] + t * t * t * v[4],
          y + 3 * u * u * t * v[1] + 3 * u * t * t * v[3] + t * t * t * v[5],
        ]);
      }
      p = out.at(-1);
    } else if (command === "a") {
      for (let i = 1; i <= 32; i++) {
        const a = (i * Math.PI) / 16;
        out.push([p[0] + v[0] * Math.sin(a), p[1] + v[0] * (1 - Math.cos(a))]);
      }
    } else throw Error("Unsupported skeleton command: " + command);
  }
  return out;
}
const rectangles = {
  "⿰": [
    [0, 0, 48, 100],
    [52, 0, 100, 100],
  ],
  "⿱": [
    [0, 0, 100, 48],
    [0, 52, 100, 100],
  ],
  "⿲": [
    [0, 0, 31, 100],
    [34, 0, 65, 100],
    [68, 0, 100, 100],
  ],
  "⿳": [
    [0, 0, 100, 31],
    [0, 34, 100, 65],
    [0, 68, 100, 100],
  ],
  "⿴": [
    [0, 0, 100, 100],
    [25, 25, 75, 75],
  ],
  "⿵": [
    [0, 0, 100, 100],
    [25, 40, 75, 90],
  ],
  "⿶": [
    [0, 0, 100, 100],
    [25, 10, 75, 65],
  ],
  "⿷": [
    [0, 0, 100, 100],
    [40, 25, 90, 75],
  ],
  "⿸": [
    [0, 0, 100, 100],
    [35, 35, 100, 100],
  ],
  "⿹": [
    [0, 0, 100, 100],
    [0, 35, 65, 100],
  ],
  "⿺": [
    [0, 0, 100, 100],
    [35, 0, 100, 65],
  ],
  "⿻": [
    [0, 0, 100, 100],
    [0, 0, 100, 100],
  ],
};
// IDS 矩形仅作粗对应，不确定匹配进审查。
export function skeleton(char, models, chain = []) {
  if (chain.includes(char)) throw Error("Cyclic skeleton reference");
  const g = models[char]?.glyph;
  if (!g) throw Error("Missing skeleton model: " + char);
  const wrap = (atoms) => atoms.map((a) => ({ ...a, path: [char, ...a.path] }));
  if (g.type === "basic_component")
    return wrap(
      g.strokes.map((s, i) => ({
        feature: s.feature,
        origin: [char, i],
        points: vectorPoints(s),
        path: [],
      })),
    );
  if (g.type === "derived_component" || g.type === "identity") {
    const base = skeleton(g.source, models, [...chain, char]);
    return wrap(
      g.type === "identity"
        ? base
        : g.strokes.flatMap((s, i) =>
            s.feature === "reference"
              ? base[s.index]
                ? [base[s.index]]
                : []
              : [
                  {
                    feature: s.feature,
                    origin: [char, i],
                    points: vectorPoints(s),
                    path: [],
                  },
                ],
          ),
    );
  }
  const rects = rectangles[g.operator];
  if (!rects || rects.length !== g.operandList.length)
    throw Error("Unsupported layout: " + g.operator);
  const parts = g.operandList.map((child, i) => {
    const atoms = skeleton(child, models, [...chain, char]),
      box = bounds(atoms.flatMap((a) => a.points));
    return atoms.map((a) => ({
      ...a,
      points: fit(a.points, box, rects[i]),
      path: [`${char}[${i}]`, ...a.path],
    }));
  });
  if (!g.order) return parts.flat();
  const result = [];
  for (const item of g.order) {
    const count = item.strokes || parts[item.index].length;
    result.push(...parts[item.index].splice(0, count));
  }
  if (parts.some((p) => p.length)) throw Error("Incomplete skeleton order");
  return result;
}
