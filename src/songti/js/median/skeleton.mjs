// 四方向细化和骨架图。保留拓扑，清除短支并桥接端点。

import { SPUR_MAX } from "./parameters.mjs";
import { N8, sub, unit } from "./vectors.mjs";

// ---------- 细化 ----------
// 四方向并行细化（S、E、N、W 轮流）：每一轮只把「该方向邻居是背景」的边界像素当候选，条件是
//   ① 前景邻居 ≥ 2（端头受保护）② 删掉后 3×3 内前景仍 8 连通（按真实 8 邻接：环上相邻，或相隔一位的两个轴向位置 N–E、E–S、S–W、W–N）。
// 不用 Zhang–Suen：它会把 2 像素宽的斜线从两端蚕食掉（点的尾巴、撇尖、钩尖）。
// 8 邻域位掩码（N NE E SE S SW W NW 对应 bit 0..7）的查找表：前景邻居数、按真实 8 邻接（环上相邻或相隔一位的两个轴向位置）是否连通、可删（≥2 个前景邻居且删后仍连通）。
const RING8 = [
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
];

const ADJ8 = RING8.map((_, i) =>
  RING8.map((__, j) => {
    const d = Math.abs(i - j),
      m = Math.min(d, 8 - d);
    return m === 1 || (m === 2 && i % 2 === 0 && j % 2 === 0);
  }),
);

const NEIGHBOR_COUNT = new Uint8Array(256),
  RING_CONNECTED = new Uint8Array(256),
  DELETABLE = new Uint8Array(256);

for (let mask = 0; mask < 256; mask++) {
  const idx = [];
  for (let i = 0; i < 8; i++) if (mask & (1 << i)) idx.push(i);
  NEIGHBOR_COUNT[mask] = idx.length;
  if (idx.length) {
    const seen = new Set([idx[0]]),
      st = [idx[0]];
    while (st.length) {
      const q = st.pop();
      for (const j of idx)
        if (!seen.has(j) && ADJ8[q][j]) {
          seen.add(j);
          st.push(j);
        }
    }
    RING_CONNECTED[mask] = seen.size === idx.length ? 1 : 0;
  }
  DELETABLE[mask] = idx.length >= 2 && RING_CONNECTED[mask] ? 1 : 0;
}

export function thin(grid, w, h) {
  const pad = 2,
    W = w + 2 * pad,
    H = h + 2 * pad,
    img = new Uint8Array(W * H);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) img[(r + pad) * W + c + pad] = grid[r * w + c];
  // 方向 S E N W 的邻居偏移（行、列）；行号向下为正，故 N 是 r-1
  const DIRS = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  // 位序与 RING8 一致：bit0=N(0,1) bit1=NE(1,1) bit2=E(1,0) bit3=SE(1,-1) bit4=S(0,-1) bit5=SW(-1,-1) bit6=W(-1,0) bit7=NW(-1,1)
  const maskAt = (c, r) =>
    (img[(r - 1) * W + c] ? 1 : 0) |
    (img[(r - 1) * W + c + 1] ? 2 : 0) |
    (img[r * W + c + 1] ? 4 : 0) |
    (img[(r + 1) * W + c + 1] ? 8 : 0) |
    (img[(r + 1) * W + c] ? 16 : 0) |
    (img[(r + 1) * W + c - 1] ? 32 : 0) |
    (img[r * W + c - 1] ? 64 : 0) |
    (img[(r - 1) * W + c - 1] ? 128 : 0);
  // 候选只可能是挨着背景的前景像素：维护一个边界像素表，每轮只查表里的像素；删掉的像素周围的前景像素下一轮进入边界表。与逐像素全扫的删除规则相同。
  // 边界表用动态数组：像素删掉后又可能重新成为边界，累计推入次数会超过像素总数（定长 typed array 越界写入会被静默丢弃，膏 第 9 笔的竖段就因此整个消失）
  const inFrontier = new Uint8Array(W * H),
    frontier = [];
  let tail = 0;
  const push = (i) => {
    if (!inFrontier[i]) {
      inFrontier[i] = 1;
      frontier[tail++] = i;
    }
  };
  for (let r = pad; r < pad + h; r++)
    for (let c = pad; c < pad + w; c++) {
      const i = r * W + c;
      if (
        img[i] &&
        !(
          img[(r - 1) * W + c] &&
          img[(r + 1) * W + c] &&
          img[r * W + c - 1] &&
          img[r * W + c + 1]
        )
      )
        push(i);
    }
  for (let cycle = 0; cycle < 100000; cycle++) {
    let changed = 0;
    for (const [dc, dr] of DIRS) {
      // 候选按删除前的图一次标出、一起删（真正的并行：同一轮里互相支撑的两个像素同时删，圆头里 2 像素宽的碎块才会被蚕食掉；
      // 逐个复核再删会把碎块留下，脯 第 11 笔的点的主路径就在碎块里乱走）。代价是锥形末段会被蚕食，由 extendSkeletonEnds 补回。
      const mark = [];
      const count = tail;
      for (let k = 0; k < count; k++) {
        const i = frontier[k],
          r = (i - (i % W)) / W,
          c = i % W;
        if (!img[i] || img[(r + dr) * W + c + dc]) continue;
        if (DELETABLE[maskAt(c, r)]) mark.push(i);
      }
      for (const i of mark) {
        img[i] = 0;
        const r = (i - (i % W)) / W,
          c = i % W;
        for (let dr2 = -1; dr2 <= 1; dr2++)
          for (let dc2 = -1; dc2 <= 1; dc2++) {
            const j = (r + dr2) * W + c + dc2;
            if (img[j]) push(j);
          }
      }
      changed += mark.length;
      // 压缩边界表：去掉已删的像素
      let write = 0;
      for (let k = 0; k < tail; k++) {
        const i = frontier[k];
        if (img[i]) frontier[write++] = i;
        else inFrontier[i] = 0;
      }
      tail = write;
    }
    if (!changed) break;
  }
  const out = new Uint8Array(w * h);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) out[r * w + c] = img[(r + pad) * W + c + pad];
  return out;
}

// ---------- 骨架端点延伸 ----------
// 四方向并行细化会从四个方向同时蚕食：端头每轮退 1 像素、两侧每轮共退 2 像素，两侧相遇时端头已退掉约半个笔宽（膏 第 9 笔横折的竖腿
// 只剩 62 单位，比右上角起笔头的毛刺还短，最长路径就选了毛刺）。把粗端的骨架终点沿末端走向在墨迹里续到快出墨迹处：
// 射线上各点的半宽须不低于端点半宽的 0.6（留在笔身里，不钻细缝，到端面前约 0.4 个半宽处停）、续出的长度 ≥ END_EXTEND_MIN；
// 细端（毛刺、衬尖）不延伸。返回补上的像素数。
const END_EXTEND_MIN = 20; // 像素（scale 2 时 10 单位）

const END_EXTEND_THICK = 14; // 端点半宽（像素）低于此视为细端，不延伸

export function extendSkeletonEnds(sk, grid, inside, D) {
  const { w, h, x0, y0, scale } = grid;
  const idx = (c, r) => r * w + c,
    inb = (c, r) => c >= 0 && r >= 0 && c < w && r < h;
  const P = (c, r) => [x0 + (c + 0.5) / scale, y0 + (r + 0.5) / scale];
  const nbrs = (c, r) =>
    N8.map(([dc, dr]) => [c + dc, r + dr]).filter(
      ([a, b]) => inb(a, b) && sk[idx(a, b)],
    );
  const ends = [];
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++)
      if (sk[idx(c, r)] && nbrs(c, r).length === 1) ends.push([c, r]);
  let added = 0;
  for (const e of ends) {
    const dEnd = D(P(e[0], e[1]));
    if (dEnd < END_EXTEND_THICK) continue;
    // 沿链往回走 ≤ 8 步取末端方向
    let cur = e,
      back = e;
    const seen = new Set([e.join(",")]);
    for (let k = 0; k < 8; k++) {
      const nn = nbrs(cur[0], cur[1]).filter((p) => !seen.has(p.join(",")));
      if (nn.length !== 1) break;
      back = cur;
      seen.add(cur.join(","));
      cur = nn[0];
    }
    const dir = unit(sub(e, back));
    if (dir[0] === 0 && dir[1] === 1 && back === e) continue;
    let last = null,
      k = 1;
    for (; k <= 400; k++) {
      const q = [e[0] + dir[0] * k, e[1] + dir[1] * k];
      if (!inb(Math.round(q[0]), Math.round(q[1]))) break;
      const p = P(q[0], q[1]);
      if (!inside(p) || D(p) < 0.6 * dEnd) break;
      last = q;
    }
    if (!last || k - 1 < END_EXTEND_MIN) continue;
    const steps = Math.ceil(Math.hypot(last[0] - e[0], last[1] - e[1]));
    for (let t = 1; t <= steps; t++) {
      const q = [
        Math.round(e[0] + ((last[0] - e[0]) * t) / steps),
        Math.round(e[1] + ((last[1] - e[1]) * t) / steps),
      ];
      if (!sk[idx(q[0], q[1])]) {
        sk[idx(q[0], q[1])] = 1;
        added++;
      }
    }
  }
  return added;
}

// ---------- 骨架断口桥接 ----------
// 细尾巴接圆头（脯 第 11 笔的点）这类颈口，细化后两侧的骨架之间会留下几个像素的断口：尾巴成了一个单独的连通分量，
// 最长路径只在圆头的环里打转。把相距 ≤ GAP_MAX 像素、连线全程在墨迹里且半宽不低于两端较小者的一半（不穿过颈口外的细缝）的
// 两个分量的最近一对像素连起来（每对分量只连一处）。
const GAP_MAX = 40; // 像素（scale 2 时 20 单位；脯 第 11 笔点尾巴与圆头之间的断口 30 像素）

export function bridgeSkeletonGaps(sk, grid, inside, D) {
  const { w, h, x0, y0, scale } = grid,
    n = w * h;
  const label = new Int32Array(n).fill(-1),
    comps = [];
  for (let i = 0; i < n; i++) {
    if (!sk[i] || label[i] >= 0) continue;
    const id = comps.length,
      stack = [i],
      px = [];
    label[i] = id;
    while (stack.length) {
      const p = stack.pop();
      px.push(p);
      const c = p % w,
        r = (p - c) / w;
      for (const [dc, dr] of N8) {
        const c2 = c + dc,
          r2 = r + dr;
        if (c2 < 0 || r2 < 0 || c2 >= w || r2 >= h) continue;
        const q = r2 * w + c2;
        if (sk[q] && label[q] < 0) {
          label[q] = id;
          stack.push(q);
        }
      }
    }
    comps.push(px);
  }
  const P = (c, r) => [x0 + (c + 0.5) / scale, y0 + (r + 0.5) / scale];
  const inb = (c, r) => c >= 0 && r >= 0 && c < w && r < h;
  const segmentInside = (a, b) => {
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])),
      dMin = Math.min(D(P(a[0], a[1])), D(P(b[0], b[1]))) * 0.5;
    for (let t = 0; t <= steps; t++) {
      const c = Math.round(a[0] + ((b[0] - a[0]) * t) / steps),
        r = Math.round(a[1] + ((b[1] - a[1]) * t) / steps);
      if (!inside(P(c, r)) || D(P(c, r)) < dMin) return false;
    }
    return true;
  };
  // 分格找近邻
  const cell = GAP_MAX + 1,
    buckets = new Map();
  comps.forEach((px, id) =>
    px.forEach((p) => {
      const c = p % w,
        r = (p - c) / w,
        key = Math.floor(c / cell) + "," + Math.floor(r / cell);
      (buckets.get(key) ?? buckets.set(key, []).get(key)).push([c, r, id]);
    }),
  );
  const best = new Map(); // 分量对 → {d, a, b}
  comps.forEach((px, id) =>
    px.forEach((p) => {
      const c = p % w,
        r = (p - c) / w;
      for (let dc = -1; dc <= 1; dc++)
        for (let dr = -1; dr <= 1; dr++) {
          for (const [c2, r2, id2] of buckets.get(
            Math.floor(c / cell) + dc + "," + (Math.floor(r / cell) + dr),
          ) ?? []) {
            if (id2 <= id) continue;
            const d = Math.hypot(c2 - c, r2 - r);
            if (d > GAP_MAX || d === 0) continue;
            const key = id + ":" + id2,
              cur = best.get(key);
            if (!cur || d < cur.d) best.set(key, { d, a: [c, r], b: [c2, r2] });
          }
        }
    }),
  );
  let bridges = 0;
  for (const { a, b } of best.values()) {
    if (!segmentInside(a, b)) continue;
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
    for (let t = 1; t < steps; t++) {
      const c = Math.round(a[0] + ((b[0] - a[0]) * t) / steps),
        r = Math.round(a[1] + ((b[1] - a[1]) * t) / steps);
      if (inb(c, r) && !sk[r * w + c]) sk[r * w + c] = 1;
    }
    bridges++;
  }
  return bridges;
}

// ---------- 骨架图 ----------
// 骨架 → 图：端点（度 ≤ 1）、交叉簇（相连的度 ≥ 3 像素）、两者之间的像素链（同一条链从两端各发现一次，去重）。
export function skeletonGraph(sk, w, h) {
  const idx = (c, r) => r * w + c,
    inb = (c, r) => c >= 0 && r >= 0 && c < w && r < h;
  const deg = new Uint8Array(w * h);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++)
      if (sk[idx(c, r)])
        for (const [dc, dr] of N8)
          if (inb(c + dc, r + dr) && sk[idx(c + dc, r + dr)]) deg[idx(c, r)]++;
  const nodeOf = new Int32Array(w * h).fill(-1),
    nodes = [],
    endpoints = [],
    clusters = [],
    seen = new Uint8Array(w * h);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const i = idx(c, r);
      if (!sk[i] || deg[i] < 3 || seen[i]) continue;
      const stack = [i],
        pixels = [];
      seen[i] = 1;
      while (stack.length) {
        const p = stack.pop();
        pixels.push(p);
        const pc = p % w,
          pr = (p - pc) / w;
        for (const [dc, dr] of N8) {
          const q = idx(pc + dc, pr + dr);
          if (!inb(pc + dc, pr + dr) || !sk[q] || seen[q] || deg[q] < 3)
            continue;
          seen[q] = 1;
          stack.push(q);
        }
      }
      const id = nodes.length;
      nodes.push({ kind: "junction", pixels });
      clusters.push(id);
      for (const p of pixels) nodeOf[p] = id;
    }
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const i = idx(c, r);
      if (!sk[i] || deg[i] > 1) continue;
      const id = nodes.length;
      nodes.push({ kind: "end", pixels: [i] });
      nodeOf[i] = id;
      endpoints.push(id);
    }
  const edges = [],
    used = new Set();
  const walkFrom = (startPixel, fromNode) => {
    const sc = startPixel % w,
      sr = (startPixel - sc) / w;
    for (const [dc, dr] of N8) {
      const c = sc + dc,
        r = sr + dr;
      if (!inb(c, r)) continue;
      const q = idx(c, r);
      if (!sk[q]) continue;
      if (nodeOf[q] >= 0) {
        if (nodeOf[q] !== fromNode)
          edges.push({ from: fromNode, to: nodeOf[q], chain: [startPixel, q] });
        continue;
      }
      const pair = Math.min(startPixel, q) + "," + Math.max(startPixel, q);
      if (used.has(pair)) continue;
      used.add(pair);
      const chain = [startPixel, q];
      let prev = startPixel,
        cur = q;
      while (nodeOf[cur] < 0) {
        const cc = cur % w,
          cr = (cur - cc) / w;
        let next = -1;
        for (const [dc2, dr2] of N8) {
          const c2 = cc + dc2,
            r2 = cr + dr2;
          if (!inb(c2, r2)) continue;
          const q2 = idx(c2, r2);
          if (
            !sk[q2] ||
            q2 === prev ||
            (nodeOf[q2] >= 0 && nodeOf[q2] === fromNode && chain.length <= 2)
          )
            continue;
          next = q2;
          break;
        }
        if (next < 0) break;
        chain.push(next);
        prev = cur;
        cur = next;
      }
      edges.push({
        from: fromNode,
        to: nodeOf[cur] >= 0 ? nodeOf[cur] : fromNode,
        chain,
      });
    }
  };
  for (const e of endpoints) walkFrom(nodes[e].pixels[0], e);
  for (const j of clusters) for (const p of nodes[j].pixels) walkFrom(p, j);
  const uniq = new Map();
  for (const e of edges) {
    if (e.to === e.from) continue;
    const key = e.chain
      .slice()
      .sort((a, b) => a - b)
      .join(",");
    if (!uniq.has(key)) uniq.set(key, e);
  }
  return { nodes, edges: [...uniq.values()], endpoints, clusters, w, h };
}

// 图上最短路径（边权 = 链长），返回经过的边序列（带方向）。
export function shortestPath(graph, from, to) {
  const adj = new Map();
  for (const e of graph.edges) {
    (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push({
      node: e.to,
      edge: e,
    });
    (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)).push({
      node: e.from,
      edge: e,
    });
  }
  const dist = new Map([[from, 0]]),
    prev = new Map(),
    queue = [from];
  while (queue.length) {
    queue.sort((a, b) => dist.get(a) - dist.get(b));
    const u = queue.shift();
    if (u === to) break;
    for (const { node, edge } of adj.get(u) ?? []) {
      const nd = dist.get(u) + edge.chain.length;
      if (nd < (dist.get(node) ?? Infinity)) {
        dist.set(node, nd);
        prev.set(node, { u, edge });
        if (!queue.includes(node)) queue.push(node);
      }
    }
  }
  if (!dist.has(to)) return null;
  const path = [];
  for (let v = to; v !== from;) {
    const { u, edge } = prev.get(v);
    path.unshift({ edge, forward: edge.from === u });
    v = u;
  }
  return path;
}

// 剪短支（衬线毛刺）、去平行链、打断所有的环（钩尖的平端围成小环；宽笔身里细化剩下一张梯子网——脯 第 11 笔点的圆头——
// 节点全是交叉、没有端点，不打成树最长路径就在网里打转）：每个环去掉最短的那条边，直到没有环为止。
export function pruneGraph(graph, scale, notes) {
  for (;;) {
    const deg = new Map();
    for (const e of graph.edges) {
      deg.set(e.from, (deg.get(e.from) ?? 0) + 1);
      deg.set(e.to, (deg.get(e.to) ?? 0) + 1);
    }
    const at = graph.edges.findIndex(
      (e) =>
        e.chain.length / scale <= SPUR_MAX &&
        ((graph.nodes[e.from].kind === "end" && deg.get(e.from) === 1) ||
          (graph.nodes[e.to].kind === "end" && deg.get(e.to) === 1)),
    );
    if (at < 0) break;
    notes.push(
      `去掉 ${Math.round(graph.edges[at].chain.length / scale)}px 的短支`,
    );
    graph.edges.splice(at, 1);
  }
  for (;;) {
    const seen = new Map();
    const dup = graph.edges.find((e) => {
      const key = Math.min(e.from, e.to) + "-" + Math.max(e.from, e.to);
      if (seen.has(key)) {
        e.twin = seen.get(key);
        return true;
      }
      seen.set(key, e);
      return false;
    });
    if (dup) {
      const drop = dup.chain.length < dup.twin.chain.length ? dup : dup.twin;
      graph.edges.splice(graph.edges.indexOf(drop), 1);
      notes.push(`去掉平行链 ${Math.round(drop.chain.length / scale)}px`);
      continue;
    }
    const adj = new Map();
    for (const e of graph.edges) {
      (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push({
        to: e.to,
        e,
      });
      (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)).push({ to: e.from, e });
    }
    const state = new Map(),
      stack = [];
    let broken = false;
    const dfs = (u, via) => {
      state.set(u, 1);
      stack.push(u);
      for (const { to, e } of adj.get(u) ?? []) {
        if (e === via) continue;
        if (state.get(to) === 1) {
          const ring = [];
          for (let i = stack.indexOf(to); i < stack.length; i++) {
            const a = stack[i],
              b = stack[i + 1] ?? to;
            const ed = graph.edges.find(
              (x) =>
                (x.from === a && x.to === b) || (x.from === b && x.to === a),
            );
            if (ed) ring.push(ed);
          }
          const total = ring.reduce((s, x) => s + x.chain.length, 0) / scale;
          {
            const drop = ring.reduce((m, x) =>
              x.chain.length < m.chain.length ? x : m,
            );
            graph.edges.splice(graph.edges.indexOf(drop), 1);
            notes.push(`打断 ${Math.round(total)}px 的环`);
            broken = true;
          }
          return;
        }
        if (!state.has(to)) dfs(to, e);
        if (broken) return;
      }
      stack.pop();
      state.set(u, 2);
    };
    for (let n = 0; n < graph.nodes.length; n++) {
      if (!state.has(n)) {
        dfs(n, null);
        if (broken) break;
      }
    }
    if (!broken) break;
  }
}
