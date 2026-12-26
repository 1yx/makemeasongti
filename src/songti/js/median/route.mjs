// 在骨架图中选一条保留真实起收、转折与行进方向的路径。
import { axisBodyLine, foldTailOf, pathTurn } from "./body.mjs";
import { HOOK_LEG_MAX, HOOK_TURN, TURN_MIN } from "./parameters.mjs";
import { polylineLength, toPoints } from "./polyline.mjs";
import { shortestPath } from "./skeleton.mjs";
import { cross, dot, median, rad, sub, unit } from "./vectors.mjs";

// 从一个端点向内走到第一个分叉。边的像素链需按行进方向读取。
function firstJunction(graph, degree, start, limit) {
  const pixels = [];
  let cur = start,
    previous = null;
  const lengths = [];
  for (let i = 0; i < limit; i++) {
    const edge = graph.edges.find(
      (e) => (e.from === cur || e.to === cur) && e !== previous,
    );
    if (!edge) return null;
    const chain = edge.from === cur ? edge.chain : [...edge.chain].reverse();
    lengths.push(chain.length);
    for (const p of chain) if (pixels.at(-1) !== p) pixels.push(p);
    previous = edge;
    cur = edge.from === cur ? edge.to : edge.from;
    if ((degree.get(cur) ?? 0) >= 3) return { pixels, cur, previous, lengths };
  }
  return null;
}

// 凸角附近的短枝可能只指向衬线。尖锐的笔锋仍可作为路径端。
function findSpurs(
  { graph, ring0, ringArea, scale, skelD },
  allTermini,
  nodePos,
  degree,
) {
  const W = (2 * median([...skelD])) / scale;
  const spurEnds = new Set();
  for (const n of allTermini) {
    const p = nodePos(n);
    const vi = ring0.reduce(
        (best, v, i) =>
          Math.hypot(v[0] - p[0], v[1] - p[1]) <
          Math.hypot(ring0[best][0] - p[0], ring0[best][1] - p[1])
            ? i
            : best,
        0,
      ),
      v = ring0[vi];
    if (Math.hypot(v[0] - p[0], v[1] - p[1]) > 0.3 * W + 4) continue;
    const a = sub(ring0[(vi + ring0.length - 1) % ring0.length], v),
      b = sub(ring0[(vi + 1) % ring0.length], v);
    const ang = Math.acos(
      Math.max(
        -1,
        Math.min(1, dot(a, b) / (Math.hypot(...a) * Math.hypot(...b) || 1)),
      ),
    );
    const convex = cross(a, b) * ringArea < 0;
    if (!convex || ang < rad(55)) continue;
    const branch = firstJunction(graph, degree, n, 50);
    if (
      branch &&
      branch.lengths.reduce((s, n) => s + n / scale, 0) <= 1.5 * W + 40
    )
      spurEnds.add(n);
  }
  return spurEnds;
}

// 提的起笔有时形成一个圆瓣。记录它的分叉和半宽，主轴确定以后再接回去。
function findLobes({ name, rings, graph, grid, D, scale }, allTermini, degree) {
  const lobes = [];
  if (/提/.test(name ?? ""))
    for (const n of allTermini) {
      const branch = firstJunction(graph, degree, n, 200);
      if (!branch) continue;
      const { pixels, cur, previous: prev } = branch;
      const pts2 = pixels.map((i) => toPoints([i], grid)[0]);
      let L = 0;
      for (let i = 1; i < pts2.length; i++)
        L += Math.hypot(
          pts2[i][0] - pts2[i - 1][0],
          pts2[i][1] - pts2[i - 1][1],
        );
      const half = pts2.map((p) => D(p) / scale),
        wB = 2 * median(half);
      if (!(L >= 2 * wB && L >= 40 && half[0] >= 0.3 * wB)) continue;
      const endP = pts2[0];
      if (
        (rings.straight ?? []).some(
          ([ri, a0, a1]) =>
            ri === 0 &&
            polylineLength(rings[0].slice(a0, a1 + 1)) >= 8 &&
            Math.hypot(
              (rings[0][a0][0] + rings[0][a1][0]) / 2 - endP[0],
              (rings[0][a0][1] + rings[0][a1][1]) / 2 - endP[1],
            ) <= wB,
        )
      )
        continue;
      const lobeDir = unit(sub(pts2[pts2.length - 2] ?? pts2[0], pts2.at(-1)));
      const others = graph.edges.filter(
        (e) => e !== prev && (e.from === cur || e.to === cur),
      );
      const away = others.map((e) => {
        const ch = e.from === cur ? e.chain : [...e.chain].reverse();
        const q = toPoints([ch[Math.min(ch.length - 1, 8)]], grid)[0];
        return unit(sub(q, pts2.at(-1)));
      });
      if (
        away.length < 2 ||
        away.some((d) => dot(lobeDir, d) > Math.cos(rad(80)))
      )
        continue;
      lobes.push({ end: n, junction: cur, pts: pts2, half });
    }
  return lobes;
}

function* routes(graph, ends) {
  for (let i = 0; i < ends.length; i++)
    for (let j = i + 1; j < ends.length; j++) {
      const from = ends[i],
        to = ends[j];
      const path = shortestPath(graph, from, to);
      if (!path) continue;
      const length = path.reduce((s, e) => s + e.edge.chain.length, 0);
      yield { from, to, path, length };
    }
}

// 环断开后也会出现端点。真端点参与的路径与全局最长路径足够接近时优先取前者。
function longest(graph, termini) {
  const realEnds = new Set(
    termini.filter((n) => graph.nodes[n].kind === "end"),
  );
  let best = null,
    bestReal = null;
  for (const candidate of routes(graph, termini)) {
    if (!best || candidate.length > best.length) best = candidate;
    const real = realEnds.has(candidate.from) || realEnds.has(candidate.to);
    if (real && (!bestReal || candidate.length > bestReal.length))
      bestReal = candidate;
  }
  if (bestReal && bestReal.length >= 0.85 * best.length) best = bestReal;
  return { best, bestReal };
}

function headMatches(pts2, name) {
  const cum = [0];
  for (let i = 1; i < pts2.length; i++)
    cum.push(
      cum.at(-1) +
        Math.hypot(pts2[i][0] - pts2[i - 1][0], pts2[i][1] - pts2[i - 1][1]),
    );
  let i = 1;
  while (i < cum.length - 1 && cum[i] < 60) i++;
  const d = unit(sub(pts2[i], pts2[0])),
    c = (name ?? "")[0];
  if (c === "竖") return Math.abs(d[0]) <= 0.35 * Math.abs(d[1]);
  if (c === "横") return Math.abs(d[1]) <= 0.35 * Math.abs(d[0]);
  if (c === "撇") return d[0] < 0 && d[1] < 0;
  if (c === "捺" || c === "点") return d[0] > 0 && d[1] < 0;
  if (c === "提") return d[0] > 0 && d[1] > 0;
  return true;
}

function pathReader(grid, name) {
  const pathPoints = (path) => {
    const out = [];
    for (const e of path) {
      const chain = toPoints(
        e.forward ? e.edge.chain : [...e.edge.chain].reverse(),
        grid,
      );
      for (const p of chain)
        if (
          !out.length ||
          Math.hypot(p[0] - out.at(-1)[0], p[1] - out.at(-1)[1]) > 0.5
        )
          out.push(p);
    }
    return out;
  };
  const headOk = (points) => headMatches(points, name);
  const headEither = (path) => {
    const p = pathPoints(path);
    return headOk(p) || headOk([...p].reverse());
  };
  return { pathPoints, headOk, headEither };
}

function avoidSpurs(ctx, reader, best, allTermini, spurEnds, nodePos) {
  const { name, graph, notes } = ctx;
  const { headEither } = reader;
  if (spurEnds.size && headEither(best.path) === false) {
    const keep = allTermini.filter((n) => !spurEnds.has(n));
    let alt = null;
    for (const option of routes(graph, keep))
      if (!alt || option.length > alt.length) alt = option;
    if (alt && headEither(alt.path)) {
      best = alt;
      notes.push(
        `折角外尖的角刺不当笔端：${[...spurEnds].map((n) => nodePos(n).map(Math.round)).join(" ")}（去掉后起笔段才是${name}）`,
      );
    }
  }
  return best;
}

// 最长路径没有经过转角时，只有同时满足起笔方向和折后走向的支路才适合替换它。
function preserveFold(ctx, reader, best, termini) {
  const { name, graph, scale, notes } = ctx;
  const { pathPoints, headOk } = reader;
  const fold = foldTailOf(name),
    hookName = /钩$/.test(name ?? "");
  const tailOk = (p, t) => {
    const d = unit(sub(p.at(-1), t.dense[t.at]));
    if (fold) return fold(d);
    return (
      t.turn >= rad(HOOK_TURN) &&
      polylineLength(t.dense.slice(t.at)) <= HOOK_LEG_MAX
    );
  };
  if (
    (fold || hookName) &&
    pathTurn(pathPoints(best.path)).turn < rad(TURN_MIN)
  ) {
    let alt = null;
    for (const { path, length } of routes(graph, termini)) {
      const pts2 = pathPoints(path),
        turned = pathTurn(pts2);
      if (turned.turn < rad(TURN_MIN)) continue;
      if (
        [pts2, [...pts2].reverse()].some((p) => {
          const t = pathTurn(p);
          return headOk(p) && tailOk(p, t);
        })
      ) {
        if (!alt || length > alt.length) alt = { path, length };
      }
    }
    if (alt) {
      notes.push(
        `${hookName && !fold ? "钩笔" : "折笔"}的主路径改取经过拐角的一条：${Math.round(alt.length / scale)}px（最长的那条 ${Math.round(best.length / scale)}px 没有拐角）`,
      );
      best = alt;
    }
  }
  return best;
}

function describeRoute(ctx, best, bestReal, termini, lobes, nodePos) {
  const { notes, scale, extended, bridged, graph } = ctx;
  notes.push(
    `主路径 ${Math.round(best.length / scale)}px，${termini.length} 个路径端${extended ? `，骨架端点延伸 ${extended} 像素` : ""}${bridged ? `，桥接断口 ${bridged} 处` : ""}`,
  );
  const keptLobes = lobes.filter((lobe) =>
    best.path.some(
      (e) => e.edge.from === lobe.junction || e.edge.to === lobe.junction,
    ),
  );
  if (keptLobes.length)
    notes.push(
      `提的起笔瓣不当笔端：${keptLobes.map((lobe) => lobe.pts[0].map(Math.round) + "（长 " + Math.round(polylineLength(lobe.pts)) + "）").join(" ")}`,
    );
  if (termini.length > 2) {
    notes.push(
      `路径端 ${termini.map((n) => `(${nodePos(n).map(Math.round)})${graph.nodes[n].kind === "end" ? "" : "簇"}`).join(" ")}；全局最长 ${Math.round(best.length / scale)}，真端点最长 ${bestReal ? Math.round(bestReal.length / scale) : "-"}，取${best === bestReal ? "真端点" : "全局"}最长`,
    );
  }
  return keptLobes;
}

// 直段的骨架偶尔停在装饰性凸角内。只有实际笔身横跨外框大部时才允许采用笔身轴。
function coverBody(ctx, best, { pathPoints, headEither }) {
  const { name, inside, box, notes } = ctx;
  let pts = pathPoints(best.path);
  const axis =
    name === "横" || name === "平撇"
      ? "x"
      : name === "竖" || name === "竖撇"
        ? "y"
        : null;
  const body = axis ? axisBodyLine(inside, box, axis) : null;
  if (body) {
    const ext = axis === "x" ? box[2] - box[0] : box[3] - box[1],
      perp = axis === "x" ? box[3] - box[1] : box[2] - box[0];
    const span =
      axis === "x"
        ? Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]))
        : Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]));
    const shaped = ext >= perp && body.span >= 0.5 * ext;
    if (shaped && (!headEither(best.path) || span < 0.75 * body.span)) {
      notes.push(
        `主路径盖不住笔身（${axis === "x" ? "横" : "竖"}跨 ${Math.round(span)}、笔身 ${Math.round(body.span)}${headEither(best.path) ? "" : "、走向不合笔名"}）：按笔身中线走 ${body.line.map((p) => p.map(Math.round).join(",")).join("→")}`,
      );
      ctx.bodyLimited = true;
      pts = body.line.map((p) => [...p]);
    }
  }
  return { pts, body };
}

function orient(pts, name, direction) {
  if (name) {
    const a = pts[0],
      b = pts.at(-1);
    const leftStart =
      name === "横" ||
      name === "平点" ||
      name === "提" ||
      /捺$/.test(name) ||
      name === "卧钩" ||
      name === "横钩";
    const higher = a[1] > b[1],
      left = a[0] < b[0],
      dy = Math.abs(a[1] - b[1]);
    const startIsA = leftStart
      ? left
      : /^横/.test(name)
        ? dy > 40
          ? higher
          : left
        : /^竖/.test(name)
          ? higher
          : dy > 20
            ? higher
            : a[0] > b[0];
    if (!startIsA) pts.reverse();
  } else if (direction?.start) {
    const d0 = Math.hypot(
        pts[0][0] - direction.start[0],
        pts[0][1] - direction.start[1],
      ),
      d1 = Math.hypot(
        pts.at(-1)[0] - direction.start[0],
        pts.at(-1)[1] - direction.start[1],
      );
    if (d1 < d0) pts.reverse();
  }
}

export function mainRoute(ctx, direction) {
  const { graph, grid, name } = ctx;
  const degree = new Map();
  for (const e of graph.edges) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }
  const allTermini = [...degree.entries()]
    .filter(([, d]) => d === 1)
    .map(([n]) => n);
  if (allTermini.length < 2) return { error: "骨架没有连通的两个路径端" };
  const nodePos = (n) => {
    const ps = graph.nodes[n].pixels;
    return toPoints(
      [Math.round(ps.reduce((t, p) => t + p, 0) / ps.length)],
      grid,
    )[0];
  };
  const spurs = findSpurs(ctx, allTermini, nodePos, degree);
  const lobes = findLobes(ctx, allTermini, degree);
  const lobeEnds = new Set(lobes.map((lobe) => lobe.end));
  const termini =
    allTermini.length - lobeEnds.size >= 2
      ? allTermini.filter((n) => !lobeEnds.has(n))
      : [...allTermini];
  let { best, bestReal } = longest(graph, termini);
  if (!best) return { error: "骨架不连通" };
  const reader = pathReader(grid, name);
  best = avoidSpurs(ctx, reader, best, allTermini, spurs, nodePos);
  best = preserveFold(ctx, reader, best, termini);
  ctx.lobes = describeRoute(ctx, best, bestReal, termini, lobes, nodePos);
  const { pts, body } = coverBody(ctx, best, reader);
  orient(pts, name, direction);
  return { pts, body };
}
