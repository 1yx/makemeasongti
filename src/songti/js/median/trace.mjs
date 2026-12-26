// 从格网提取骨架主路径，按笔名定向，沿笔身测量并串接各段。

import { medianTransition } from "../median-transitions.mjs";
import { axisBodyLine, foldTailOf, pathTurn, sampler } from "./body.mjs";
import { applyCaps } from "./caps.mjs";
import { boundsOf, edt, pathToRings, rasterize } from "./grid.mjs";
import { measureLegs } from "./legs.mjs";
import {
  HOOK_LEG_MAX,
  HOOK_TURN,
  RASTER_SCALE,
  SIMPLIFY_EPS,
  TURN_MIN,
} from "./parameters.mjs";
import { polylineLength, resampleN, simplify, toPoints } from "./polyline.mjs";
import { buildProfile } from "./profile.mjs";
import {
  bridgeSkeletonGaps,
  extendSkeletonEnds,
  pruneGraph,
  shortestPath,
  skeletonGraph,
  thin,
} from "./skeleton.mjs";
import {
  add,
  cross,
  dot,
  median,
  rad,
  signedArea,
  sub,
  unit,
} from "./vectors.mjs";

export function outlineMedian(
  strokePath,
  feature = null,
  { scale = RASTER_SCALE, direction = null, eps = SIMPLIFY_EPS } = {},
) {
  const notes = [];
  const rings =
    typeof strokePath === "string" ? pathToRings(strokePath) : strokePath;
  const name = typeof feature === "string" ? feature : null;
  const box = boundsOf(rings, 4);
  const grid = rasterize(rings, box, scale);
  const dist = edt(grid.data, grid.w, grid.h);
  const skeletonData = thin(grid.data, grid.w, grid.h);
  const skeleton = {
    w: grid.w,
    h: grid.h,
    x0: grid.x0,
    y0: grid.y0,
    scale,
    data: skeletonData,
  };
  const { inside, D } = sampler(rings, grid, dist);
  const skelD = [];
  for (let i = 0; i < skeletonData.length; i++)
    if (skeletonData[i]) skelD.push(D(toPoints([i], grid)[0]));
  // 粗端的骨架终点续到快出墨迹处（细化会从端头蚕食掉约半个笔宽）
  const extended = extendSkeletonEnds(skeletonData, grid, inside, D);
  // 颈口的断口连上（细尾巴接圆头）
  const bridged = bridgeSkeletonGaps(skeletonData, grid, inside, D);
  const graph = skeletonGraph(skeletonData, grid.w, grid.h);
  pruneGraph(graph, scale, notes);
  const ring0 = rings
      .slice()
      .sort((x, y) => Math.abs(signedArea(y)) - Math.abs(signedArea(x)))[0],
    ringArea = signedArea(ring0);

  // 路径端 = 度为 1 的节点；取最长的一条为主路径。打断环之后网的边缘也会出现度为 1 的节点（它们本是交叉），细尾巴接圆头的笔
  // （脯 第 11 笔的点）圆头里的网边缘互连成的主路径会把真正的尾巴丢掉：所以有真正骨架端点（kind 为 end）参与的路径里最长的一条
  // 达到全局最长路径的 85% 以上时就取它。钩尖、横的左端常带小环或小簇，打断后是交叉簇而不是端点（膀 第 13 笔横折钩），
  // 只有它们参与的那条要长得多时仍取全局最长的那条。
  const degree = new Map();
  for (const e of graph.edges) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }
  const allTermini = [...degree.entries()]
    .filter(([, d]) => d === 1)
    .map(([n]) => n);
  if (allTermini.length < 2)
    return {
      points: null,
      notes: [...notes, "骨架没有连通的两个路径端"],
      skeleton,
      grid,
      dist,
    };
  // 折角外尖里的角刺：折笔拐角的外尖角（没有肩部衬线切掉的）里骨架会伸出一根短枝——赢 第 3 笔竖折的折角外尖里那根 69 长，比上面的竖（40）还长，
  // 按最长路径它就被当成起笔端、真正的竖反而丢了。角刺的末端落在轮廓的钝角顶点上（内角 ≥ 55°），且离最近的交叉点很近（不超过 1.5 倍笔宽 + 40）；
  // 真正的笔端不会这样：粗端在端面正中（离顶点半个笔宽），尖端的楔角又很锐（撇尖、钩尖 < 50°）。这种端不当笔的一端，除非剩下的不够两个。
  const nodePos = (n) => {
    const ps = graph.nodes[n].pixels;
    return toPoints(
      [Math.round(ps.reduce((t, p) => t + p, 0) / ps.length)],
      grid,
    )[0];
  };
  const W = (2 * median([...skelD])) / scale; // 字形单位（D 给的是栅格像素）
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
    // 凹点的内角是 360° − 边夹角，只有凸点（边夹角即内角）才算
    const convex = cross(a, b) * ringArea < 0; // a＝prev−v、b＝next−v：凸点（顺时针多边形右转、逆时针左转）时这个叉积与面积符号相反
    if (!convex || ang < rad(55)) continue;
    // 到最近交叉点的枝长
    let L = 0,
      cur = n,
      prev = null,
      ok = false;
    for (let steps = 0; steps < 50; steps++) {
      const e = graph.edges.find(
        (e) => (e.from === cur || e.to === cur) && e !== prev,
      );
      if (!e) break;
      const next = e.from === cur ? e.to : e.from;
      L += e.chain.length / scale;
      prev = e;
      cur = next;
      if ((degree.get(cur) ?? 0) >= 3) {
        ok = true;
        break;
      }
    }
    if (ok && L <= 1.5 * W + 40) spurEnds.add(n);
  }
  // 只是候选：去掉它之后的主路径，起笔段的走向得更符合笔名才采用（钩尖也是钝角顶点、也离拐角很近，化 第 4 笔竖弯钩的钩尖就是这样，不能去掉）
  // 提的起笔瓣：宋体的提（次、冷 的提）起笔顿成一个圆头的长瓣挂在提的根部，上头还有一道细的入笔尾巴（资 第 2 笔：瓣 90 长、宽 24），
  // 骨架在瓣里只有正中一根。用户画的：从尾巴左端进、沿瓣的左侧下去、到底转回来、沿右侧上来再提——所以瓣不当笔的一端（否则最长路径
  // 把瓣当成起笔段、尾巴丢掉），量完腿后再把这一圈插回根部。判法：笔名带「提」，骨架真端点、圆头（端点的半宽 ≥ 枝宽的 0.3，且端点 1 倍枝宽内没有平直端边），
  // 到交叉点的枝长 ≥ 2 倍枝宽且 ≥ 40，交叉点度 ≥ 3 且瓣朝后挂着（与另外两枝的夹角都 ≥ 80°；带宽里打断梯子网留下的假端点与提同向，不算）。
  // 端点半宽的门槛原是 0.35：瓣的圆头在 0.335 以上、提尖在 0.28 以下，0.35 卡在圆头那一簇的临界上——润、沉、潮、冷 等 32 笔的圆头是 0.335–0.349，差一点没判上，
  // 中线从瓣底起笔（用户 2026-12-11：汁 是标准，氵 的提画法要一致）；挂到 0.30，两簇的正中。竖提 的竖顶也在 0.30 上下，被「近旁有平直端边」挡在外面。
  const lobes = [];
  if (/提/.test(name ?? ""))
    for (const n of allTermini) {
      let cur = n,
        prev = null;
      const pixels = [];
      let reached = false;
      for (let steps = 0; steps < 200; steps++) {
        const e = graph.edges.find(
          (e) => (e.from === cur || e.to === cur) && e !== prev,
        );
        if (!e) break;
        const chain = e.from === cur ? e.chain : [...e.chain].reverse();
        for (const i of chain) if (pixels.at(-1) !== i) pixels.push(i);
        prev = e;
        cur = e.to === cur ? e.from : e.to;
        if ((degree.get(cur) ?? 0) >= 3) {
          reached = true;
          break;
        }
      }
      if (!reached) continue;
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
      // 瓣须「朝后」挂着：在交叉点处它与另外两条枝的夹角都 ≥ 80°（带宽里的假端点——打断梯子网留下的——与提同向，不算）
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
  const lobeEnds = new Set(lobes.map((lobe) => lobe.end));
  // 瓣不当笔端是定的（不像角刺还要看起笔段走向）；去掉后不够两个端时才留
  const termini =
    allTermini.length - lobeEnds.size >= 2
      ? allTermini.filter((n) => !lobeEnds.has(n))
      : [...allTermini];
  const realEnds = new Set(
    termini.filter((n) => graph.nodes[n].kind === "end"),
  );
  let best = null,
    bestReal = null;
  for (let i = 0; i < termini.length; i++)
    for (let j = i + 1; j < termini.length; j++) {
      const path = shortestPath(graph, termini[i], termini[j]);
      if (!path) continue;
      const length = path.reduce((s, e) => s + e.edge.chain.length, 0),
        real = realEnds.has(termini[i]) || realEnds.has(termini[j]);
      if (!best || length > best.length) best = { path, length };
      if (real && (!bestReal || length > bestReal.length))
        bestReal = { path, length };
    }
  if (bestReal && bestReal.length >= 0.85 * best.length) best = bestReal;
  if (!best)
    return {
      points: null,
      notes: [...notes, "骨架不连通"],
      skeleton,
      grid,
      dist,
    };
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
  // 起笔段走向是否符合笔名的头一个成分（竖→竖直、横→水平、撇→左下、捺／点→右下、提→右上）；别的成分不置可否
  const headOk = (pts2) => {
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
  };
  // 路径的方向此时还没定（后面按笔名定向），两种走向都算
  const headEither = (path) => {
    const p = pathPoints(path);
    return headOk(p) || headOk([...p].reverse());
  };
  if (spurEnds.size && headEither(best.path) === false) {
    const keep = allTermini.filter((n) => !spurEnds.has(n));
    let alt = null;
    if (keep.length >= 2)
      for (let i = 0; i < keep.length; i++)
        for (let j = i + 1; j < keep.length; j++) {
          const path = shortestPath(graph, keep[i], keep[j]);
          if (!path) continue;
          const length = path.reduce((t, e) => t + e.edge.chain.length, 0);
          if (!alt || length > alt.length) alt = { path, length };
        }
    if (alt && headEither(alt.path)) {
      best = alt;
      notes.push(
        `折角外尖的角刺不当笔端：${[...spurEnds].map((n) => nodePos(n).map(Math.round)).join(" ")}（去掉后起笔段才是${name}）`,
      );
    }
  }
  // 折笔的主路径要经过拐角（用户 2026-12-12 保存 亸 第 6 笔横撇：横从左端走到右段、拐角、撇到尖；勃 第 5 笔、蟹 第 2 笔同一种）：
  // 撇腿挂在横的右段下面时，横的左右两端之间的路径最长、整条没有拐角，撇腿就不在中线上——量出来沿横走到头（亸 6、勃 5），
  // 或者只有横、过不了长度门禁（蟹 2）。笔名是「横／竖／撇／点 + 撇／折／提／点／弯」起头的折笔，而最长路径上没有转角 ≥ TURN_MIN 的，
  // 改取经过拐角、起笔段与拐过去之后的走向都合笔名的最长路径；没有这样的路径就照旧
  // 钩笔同理（用户 2026-12-12 保存 寝 第 11 笔横钩）：钩是横的右端下挂着的一块实心楔子，横的左右两端之间仍是最长路径，钩就不在中线上——
  // 横钩「直」一类的 14 笔都是这样（勃 4、懿 5、挥 5、膀 10……）。钩笔的主路径末端要拐出钩：最大转角处之后（钩腿）不超过 250、转角 ≥ 60° 才认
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
    for (let i = 0; i < termini.length; i++)
      for (let j = i + 1; j < termini.length; j++) {
        const path = shortestPath(graph, termini[i], termini[j]);
        if (!path) continue;
        const pts2 = pathPoints(path),
          turned = pathTurn(pts2);
        if (turned.turn < rad(TURN_MIN)) continue;
        const length = path.reduce((s, e) => s + e.edge.chain.length, 0);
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
  notes.push(
    `主路径 ${Math.round(best.length / scale)}px，${termini.length} 个路径端${extended ? `，骨架端点延伸 ${extended} 像素` : ""}${bridged ? `，桥接断口 ${bridged} 处` : ""}`,
  );
  // 提的起笔瓣：只留主路径真经过其交叉点的（尾巴→提 那条），其余忽略
  const keptLobes = lobes.filter((lobe) =>
    best.path.some(
      (e) => e.edge.from === lobe.junction || e.edge.to === lobe.junction,
    ),
  );
  if (keptLobes.length)
    notes.push(
      `提的起笔瓣不当笔端：${keptLobes.map((lobe) => lobe.pts[0].map(Math.round) + "（长 " + Math.round(polylineLength(lobe.pts)) + "）").join(" ")}`,
    );
  // 路径端多于两个时记下各端的位置与种类（真端点／打断环后留下的簇）和两条候选长度，排查主路径选错时看（腕 第 9 笔横撇）
  if (termini.length > 2) {
    const nodePos = (n) => {
      const ps = graph.nodes[n].pixels;
      return toPoints(
        [Math.round(ps.reduce((t, p) => t + p, 0) / ps.length)],
        grid,
      )[0].map(Math.round);
    };
    notes.push(
      `路径端 ${termini.map((n) => `(${nodePos(n)})${graph.nodes[n].kind === "end" ? "" : "簇"}`).join(" ")}；全局最长 ${Math.round(best.length / scale)}，真端点最长 ${bestReal ? Math.round(bestReal.length / scale) : "-"}，取${best === bestReal ? "真端点" : "全局"}最长`,
    );
  }
  let pts = [];
  for (const e of best.path) {
    const chain = toPoints(
      e.forward ? e.edge.chain : [...e.edge.chain].reverse(),
      grid,
    );
    for (const p of chain)
      if (
        !pts.length ||
        Math.hypot(p[0] - pts.at(-1)[0], p[1] - pts.at(-1)[1]) > 0.5
      )
        pts.push(p);
  }

  // 纯横、纯竖的主路径盖不住笔身时按笔身的中线走（用户 2026-12-12 保存 飕 第 7 笔横）：短横右端的收笔鳞又高又宽，细化把鳞下方那一段横身的骨架吃掉了，
  // 只剩左段和斜着伸进鳞里的斜枝——最长路径从横的左端斜着爬进鳞（跨 61、域 110）；跳 5、蹦 5、璞 2 等十几笔同样。
  // 并进来的别笔墨也会把主路径带走：薜 16、票 5、凋 6 的竖带着半截横，氯 7 的横带着上一笔的竖尾，聋 8 的竖带着捺脚——最长路径拐进那块墨里。
  // 横（平撇）、竖（竖撇）的区域沿轴线不短于横跨（竖着的区域叫横是对应错了，不替它编一条短线），笔身中线（axisBodyLine）盖得住区域的一半以上时：
  // 主路径两种走向都不合笔名（起笔段不是横平竖直），或沿轴线的跨度不到笔身的 75% 且不是落在同一条笔身上的一小段，就用笔身中线当主路径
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
    // 跨度不够的哪怕落在同一条笔身上也换：短横的鳞又高又宽时主路径只有左段、末几站的截面中点翘进鳞里（斌 8：跨 92、笔身 130，中线末点翘高 38）
    if (shaped && (!headEither(best.path) || span < 0.75 * body.span)) {
      notes.push(
        `主路径盖不住笔身（${axis === "x" ? "横" : "竖"}跨 ${Math.round(span)}、笔身 ${Math.round(body.span)}${headEither(best.path) ? "" : "、走向不合笔名"}）：按笔身中线走 ${body.line.map((p) => p.map(Math.round).join(",")).join("→")}`,
      );
      pts = body.line.map((p) => [...p]);
    }
  }
  // 方向：按笔名。纯横、横钩、平点、提、捺类（捺、平捺）、卧钩起笔在左端（横会上扬、提往右上、平捺右端略高，不能按高低定；
  // 平点是写平的点，从左往右——原先归在「其余取高的一端、差不多高时在右上」，雨字头的四个点里有从右往左的，儒 第 7–10 笔全是；用户 2026-12-11 定，任务 7.3 ①）；
  // 带折的横类（横折、横折钩、横撇……）横在顶上，起笔在高的一端（横折钩的横可能被切进邻笔，左端就成了钩尖），两端差不多高再取左；
  // 竖类起笔在上端；其余（撇、点、撇折、竖撇以外的弯钩、斜钩……）起笔在高的一端，差不多高时撇／点类在右上。
  // 不给笔名时按 direction.start（旧中线的起笔点）定向。
  if (name) {
    const a = pts[0],
      b = pts.at(-1);
    // 竖提 起笔在竖的顶端（竖类），不在左端：左端是竖的底、提的根。原先归在「提类起笔在左端」，即 底 氏 的 竖提 中线从底往顶画（任务 7.3）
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

  const ctx = {
    rings,
    grid,
    scale,
    inside,
    D,
    dist,
    name,
    notes,
    lobes: keptLobes,
    ring0: rings
      .slice()
      .sort((x, y) => Math.abs(signedArea(y)) - Math.abs(signedArea(x)))[0],
  };
  const straightEnds = measureLegs(ctx, pts);
  if (!straightEnds)
    return {
      points: null,
      notes: [...notes, "切腿失败"],
      skeleton,
      grid,
      dist,
    };
  let { points, caps } = applyCaps(ctx, straightEnds);

  // 轻度平滑（两端不动）+ 出区的点收进墨迹。先把「出去又绕回原处」的小游程去掉（宽笔身的骨架网里主路径会在网眼间绕一圈：
  // 脯 第 11 笔点的圆头里 (872,752)→(859,762)→(875,752)）：两点相距 < EXCURSION_CLOSE 而中间走过的弧长 > 20 的，中间那段删掉。
  const EXCURSION_CLOSE = 12;
  for (let found = true; found && points.length > 2;) {
    found = false;
    for (let i = 0; i < points.length - 2 && !found; i++)
      for (let j = i + 2; j < points.length; j++) {
        if (
          Math.hypot(
            points[i][0] - points[j][0],
            points[i][1] - points[j][1],
          ) >= EXCURSION_CLOSE
        )
          continue;
        if (polylineLength(points.slice(i, j + 1)) <= 20) break;
        notes.push(`去掉 ${i + 1}→${j + 1} 点间绕回原处的游程`);
        points = [...points.slice(0, i + 1), ...points.slice(j)];
        found = true;
        break;
      }
  }
  // 提的起笔瓣：在主路径上离瓣的交叉点最近处插一圈——沿瓣的骨架下去（靠进笔那一侧偏 0.4 倍半宽）、到底转回（半圆）、沿另一侧上来
  let detourTotal = 0;
  for (const lobe of ctx.lobes) {
    const J = lobe.pts.at(-1),
      S = [...lobe.pts].reverse(); // 从交叉点向瓣底
    let at = 0;
    for (let i = 1; i < points.length; i++)
      if (
        Math.hypot(points[i][0] - J[0], points[i][1] - J[1]) <
        Math.hypot(points[at][0] - J[0], points[at][1] - J[1])
      )
        at = i;
    if (Math.hypot(points[at][0] - J[0], points[at][1] - J[1]) > 25) continue;
    // 走向取前后各 10 个点的弦：逐像素的弦在细小的左右抖动处会翻到对面，偏出去的两臂就来回跳、长度翻倍
    const normals = S.map((p, i) => {
      const a = S[Math.max(0, i - 10)],
        b = S[Math.min(S.length - 1, i + 10)],
        t = unit(sub(b, a));
      return [-t[1], t[0]];
    });
    const incoming = at > 0 ? unit(sub(points[at], points[at - 1])) : [1, 0];
    // 下去的一臂在进笔来的那一侧（从尾巴过来，就顺着靠近尾巴的那侧下去），上来走另一侧
    const sign = dot(normals[0], [-incoming[0], -incoming[1]]) >= 0 ? 1 : -1;
    // 两臂只错开一点：资 第 2 笔的瓣宽 70，用户画的两臂相距 12（各离骨架中线 5–6），不是贴着瓣的两侧——顿笔的墨是压出来的，笔路只是下去又上来
    const offset = lobe.pts.map((_, i) =>
      Math.min(8, Math.max(4, 0.17 * lobe.half[i])),
    );
    const out = S.map((p, i) => add(p, normals[i], sign * offset[i]));
    const dirEnd = unit(sub(S.at(-1), S.at(-2))),
      turn = add(S.at(-1), dirEnd, offset.at(-1));
    const back = S.map((p, i) =>
      add(p, normals[i], -sign * offset[i]),
    ).reverse();
    points = [
      ...points.slice(0, at + 1),
      ...out,
      turn,
      ...back,
      ...points.slice(at + 1),
    ];
    detourTotal += polylineLength([...out, turn, ...back]);
    notes.push(
      `提的起笔瓣：在 ${J.map(Math.round)} 处下去再上来（两臂各离瓣的中线 ${offset[Math.floor(offset.length / 2)].toFixed(1)}，下去靠${sign > 0 ? "后" : "前"}一侧）`,
    );
  }
  let line = resampleN(
    points,
    Math.max(6, Math.round(polylineLength(points) / 3)),
  );
  line = line.map((p, i) => {
    if (i === 0 || i === line.length - 1) return p;
    let x = 0,
      y = 0,
      c = 0;
    for (
      let j = Math.max(0, i - 1);
      j <= Math.min(line.length - 1, i + 1);
      j++
    ) {
      x += line[j][0];
      y += line[j][1];
      c++;
    }
    return [x / c, y / c];
  });
  const centered0 = line.map((p) => {
    if (inside(p)) return p;
    let bestP = null;
    for (let dx = -6; dx <= 6; dx++)
      for (let dy = -6; dy <= 6; dy++) {
        const q = [p[0] + dx, p[1] + dy];
        if (inside(q) && (!bestP || D(q) > D(bestP))) bestP = q;
      }
    if (bestP) notes.push(`点 ${p.map(Math.round)} 出区，收点`);
    return bestP ?? p;
  });
  // 起收端的折返点：端点（端帽中点，或上面收进来的点）之后的第一个路径点若往回走（与后续走向夹角 > 90°），去掉——
  // 端帽边落在轮廓的细刺上时端帽中点会出区，收点后跑到第一个路径点的后面
  let centered = centered0;
  const doublesBack = (a, b, c) => dot(sub(b, a), sub(c, b)) < 0;
  while (
    centered.length > 2 &&
    doublesBack(centered[0], centered[1], centered[2])
  ) {
    notes.push(`起端折返点 ${centered[1].map(Math.round)} 去掉`);
    centered = [centered[0], ...centered.slice(2)];
  }
  while (
    centered.length > 2 &&
    doublesBack(centered.at(-1), centered.at(-2), centered.at(-3))
  ) {
    notes.push(`收端折返点 ${centered.at(-2).map(Math.round)} 去掉`);
    centered = [...centered.slice(0, -2), centered.at(-1)];
  }
  // 坐标取整（与产物里现有的中线一致）；取整后落到墨迹外的点保留原值
  // 取整后须仍在墨迹内：栅格的 inside 按像素中心判，出墨迹处的端点、悬针尖取整后可能落在轮廓外不到 1 单位（编 第 8 笔）——
  // 按与栅格化同一套偶奇规则再判一次，不在就沿中线往邻点收一点（最多 4 单位）。
  const exact = (p) => {
    let c = false;
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length];
        if ((a[1] <= p[1] && p[1] < b[1]) || (b[1] <= p[1] && p[1] < a[1])) {
          if (a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]) > p[0])
            c = !c;
        }
      }
    return c;
  };
  const inInk = (p) => inside(p) && exact(p);
  const pullIn = (p, q) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    for (let s = 0.5; s <= 4; s += 0.25) {
      const v = add(p, sub(q, p), s / len);
      if (inInk(v)) return v;
    }
    return p;
  };
  const out = simplify(centered, eps).map((p, i, arr) => {
    const r = [Math.round(p[0]), Math.round(p[1])];
    if (inInk(r)) return r;
    const v = pullIn(inInk(p) ? r : p, arr[i === 0 ? 1 : i - 1]);
    return inInk(v) ? v : p;
  });
  // 量出来的横离开了笔身中线（用户 2026-12-13 保存 蜒 第 9 笔横）：并进来的斜笔尾巴搭在横身上方鼓成一块，最长路径沿横身走，可块下那一段的截面中点被抬进块里，
  // 量出来的中线翘上去 37。纯横的笔身中线量得出、下缘平的那一段铺满区域（上扬的横、提一样翘起来的不算），中线上的点离笔身中线超过 0.8 倍笔身厚的，
  // 按笔身中线走、走到下缘平的那一段的两头。
  let final = out;
  const ext0 = box[2] - box[0];
  if (
    name === "横" &&
    body &&
    out.length >= 2 &&
    ext0 >= box[3] - box[1] &&
    body.reach >= 0.85 * ext0
  ) {
    const stray = Math.max(
      ...out.map((p) => Math.abs(p[1] - body.reachLine[0][1])),
    );
    if (stray > 0.8 * body.thick) {
      notes.push(
        `量出的中线离开笔身中线（横离中线最远 ${Math.round(stray)}、笔身厚 ${Math.round(body.thick)}）：按笔身中线走 ${body.reachLine.map((p) => p.map(Math.round).join(",")).join("→")}`,
      );
      final = body.reachLine
        .map((p) => [Math.round(p[0]), Math.round(p[1])])
        .map((p, i) =>
          inInk(p) ? p : pullIn(p, final[Math.min(i, final.length - 1)]),
        );
    }
  }
  // 转折修整放在最终剖面和像素门禁之前。只改局部，不能越出轮廓或改变整笔走向。
  const adjusted = rings.length === 1 && medianTransition(final, ring0, name);
  if (adjusted) {
    const next = simplify(adjusted, 0.45).map((p, i, line) => {
      const near = line[i ? i - 1 : 1];
      return inInk(p) ? p : pullIn(p, near);
    });
    const valid = next.every((p, i) => {
      if (!inInk(p)) return false;
      if (!i) return true;
      const a = next[i - 1],
        n = Math.ceil(Math.hypot(...sub(p, a)) / 3);
      for (let k = 1; k < n; k++)
        if (!exact(add(a, sub(p, a), k / n))) return false;
      return true;
    });
    if (valid && Math.abs(polylineLength(next) - polylineLength(final)) < 40)
      final = next;
  }
  return {
    points: final.length >= 2 ? final : null,
    notes,
    caps,
    legs: ctx.legs ?? [],
    profile: buildProfile(ctx.legProfiles ?? [], caps, final),
    skeleton,
    grid,
    dist,
    detour: detourTotal,
  };
}
