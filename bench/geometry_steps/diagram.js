import { labelEdges } from "./labels.js";
const palette = [
  "#007768",
  "#345fb8",
  "#9a48a2",
  "#c05216",
  "#477640",
  "#a74565",
  "#127891",
  "#775a2c",
];
const paint = (i) => "--c:" + palette[i % palette.length];
const $ = (id) => document.getElementById(id);
const number = (n) => Number(n.toFixed(4));
const source = (c) => /^\d+$/.test(c[0]);
const failures = (m) => m.flag || m.limits?.[3]?.join("、");
const samples = (e) => e.visible?.map((r) => r[2]) ?? [e];
const curve = (e) =>
  !e.bow
    ? "直线"
    : e.bend === 3
      ? "复合弧"
      : e.bowLimit != null && e.bow <= e.bowLimit
        ? "微弧"
        : "弧线";
const describe = (e) =>
  e.visible?.length === 0
    ? "整边共用"
    : (e.visible ? "局部共用 · " : "") + curve(e);
function box(points, extra) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const x = Math.min(...xs),
    y = Math.max(...ys);
  const w = Math.max(...xs) - x,
    h = y - Math.min(...ys);
  const margin = Math.max(1, extra * Math.max(w, h));
  return [x - margin, -y - margin, w + 2 * margin, h + 2 * margin].join(" ");
}
function svg(points, body, margin = 0.07) {
  return (
    '<svg viewBox="' +
    box(points, margin) +
    '"><g transform="scale(1,-1)">' +
    body +
    "</g></svg>"
  );
}
function chain(previous, e) {
  const points = [previous];
  let html = "";
  for (const cmd of e.path) {
    const end = cmd.slice(1, 3);
    const control = cmd.slice(3);
    const d =
      "M" +
      points.at(-1) +
      (control.length ? " Q" + control + " " : " L") +
      end;
    if (control.length) points.push(control);
    points.push(end);
    html +=
      '<path class="' +
      (source(cmd) ? "shared" : "") +
      '" d="' +
      d +
      '"/><path class="hit" d="' +
      d +
      '"/>';
  }
  return { html, points };
}
function definition(m) {
  if (m.rule)
    return (
      m.rule +
      (m.bowLimit != null
        ? " · 弓高比上限 " + number(m.bowLimit) + "% · 接点容差 0.01°"
        : "") +
      (m.flag ? " · " + m.flag : " · 符合")
    );
  const [n, cap, turn, flags] = m.limits;
  if (!flags) return "可用参考 " + n + " 字，暂不定上限";
  return (
    "参考 " +
    n +
    " 字 · 方向中位数 " +
    m.limits[4] +
    "° · 曲线 " +
    m.limits[5] +
    " 字 · 弓高比上限 " +
    number(cap) +
    "% · 接点转角上限 " +
    number(turn) +
    "°" +
    (flags.length ? " · 超出范围 " + flags.join("、") : " · 范围内")
  );
}
function detail(e, i) {
  let html =
    "<p><strong>第 " +
    (i + 1) +
    " 边　" +
    e.role +
    "</strong>　" +
    describe(e) +
    "　方向 " +
    number(e.dir) +
    "°　整边弓高比 " +
    number(e.bow) +
    "%　最大接点转角 " +
    number(e.turn) +
    "°</p>";
  const commands = e.path.map((c) => c[0]);
  const cross = [
    ...new Set(
      commands.filter((k) => k.startsWith("X")).map((k) => k.slice(1)),
    ),
  ];
  const notes = [];
  if (e.crossEdge) {
    const h = e.crossEdge;
    notes.push(
      h.rule + " " + h.angle + "°，向左突出 " + h.projection +
      "，笔身宽 " + h.width + "，与第 " + h.neighbor + " 笔共用切分桥",
    );
  }
  if (commands.some((c) => c === "Q" || c === "L"))
    notes.push(
      "原字矢量 " +
        commands.filter((k) => k === "L" || k === "Q").length +
        " 段",
    );
  if (e.sources.length && !e.crossEdge) notes.push("与第 " + e.sources.join("、") + " 笔共用");
  if (cross.length) notes.push("与第 " + cross.join("、") + " 笔穿越");
  if (commands.includes("?")) notes.push("部分来源未明");
  if (e.seamLimit != null) notes.push("接缝上限 " + number(e.seamLimit) + "°");
  if (commands.includes("B")) notes.push("跨过已登记缺口");
  if (e.seam) notes.push("接缝最大转角 " + number(e.seam) + "°");
  html += "<p>" + notes.join("　") + "</p>";
  if (e.visible?.length === 0)
    html += "<p>整边与邻笔共用，只检查接缝，不据此推定未覆盖时的边形。</p>";
  samples(e).forEach((m, j) => {
    html +=
      '<p class="' +
      (failures(m) ? "warn" : "") +
      '">' +
      (e.visible
        ? "露出段 " +
          (j + 1) +
          " · 方向 " +
          number(m.dir) +
          "° · 弓高比 " +
          number(m.bow) +
          "% · 转角 " +
          number(m.turn) +
          "°　"
        : "") +
      definition(m) +
      "</p>";
  });
  return html;
}
export function mount(doc, num) {
  const r = doc.strokes[num - 1],
    path = doc.paths[num - 1],
    es = r.edges;
  $("stroke").textContent =
    doc.char + " · 第 " + num + " 笔 · " + r.name + "　" + es.length + " 边";
  $("status").textContent =
    "成稿存档 · " +
    doc.state +
    "　　拆边诊断 · " +
    r.status +
    "　" +
    r.notes.join("、") +
    (r.review ? "　" + r.review : "") +
    r.bugs.map(([id]) => "　已登记字体 BUG " + id).join("");
  $("status").className = r.status === "几何疑点" ? "warn" : "muted";
  const chains = es.map((e, i) =>
    chain(
      es
        .at(i - 1)
        .path.at(-1)
        .slice(1, 3),
      e,
    ),
  );
  const all = chains.flatMap((e) => e.points);
  const outline = '<path d="' + path + '" fill="#cde9de"/>';
  const background =
    '<path fill="#dce5e1" fill-rule="evenodd" d="' + doc.raw + '"/>';
  const bug = r.bugs
    .map(
      ([, pts]) =>
        '<path d="M' +
        pts.join(" L") +
        '" fill="none" stroke="#ca4517" stroke-width="3" vector-effect="non-scaling-stroke"/>',
    )
    .join("");
  const overlaps = (r.overlap || [])
    .flatMap((o) => o[3])
    .map((p) => '<path fill="#fb8943" d="M' + p.join(" L") + 'Z"/>')
    .join("");
  const ink = doc.raw.match(/[+-]?[\d.]+(?:e[+-]?\d+)?/gi).map(Number);
  const bounds = ink.flatMap((x, i) => (i % 2 ? [] : [[x, ink[i + 1]]]));
  let locked = -1;
  function highlight(idx) {
    for (const node of $("sample").querySelectorAll("[data-edge]")) {
      node.classList.toggle("active", idx === +node.dataset.edge);
      node.classList.toggle("dim", idx >= 0 && idx !== +node.dataset.edge);
    }
    $("detail").innerHTML =
      idx >= 0
        ? detail(es[idx], idx)
        : (es.some(e => e.crossEdge)
            ? "第 " + (es.findIndex(e => e.crossEdge) + 1) +
              " 边与相邻笔缘形成反向尖角，点击查看接缝。"
            : "悬停查看每条边的方向、弓高比和接点转角。点击锁定并放大，再次点击恢复全笔。") +
          (r.overlap?.length ? " 橙色区域为邻笔重复占有的墨迹。" : "") +
          (r.bugs.length ? " 已登记的缺口只在测量时跨过。" : "");
  }
  function draw() {
    const mid = $("median").checked
      ? '<path d="M' +
        doc.medians[num - 1].join(" L") +
        '" stroke="#c95024" fill="none" stroke-width="1.6" vector-effect="non-scaling-stroke"/>'
      : "";
    const target = locked >= 0 ? chains[locked].points : all;
    $("glyph").innerHTML = svg(
      bounds,
      ($("bg").checked ? background : "") +
        '<path fill="#007664" d="' +
        path +
        '"/>' +
        mid +
        overlaps,
    );
    const stroke = chains
      .map(
        (c, i) =>
          '<g class="edge" style="' +
          paint(i) +
          '" data-edge="' +
          i +
          '">' +
          c.html +
          "</g>",
      )
      .join("");
    $("vector").innerHTML = svg(
      target,
      (locked >= 0 && $("bg").checked ? background : "") +
        outline +
        mid +
        stroke +
        overlaps +
        bug,
      locked >= 0 ? 0.26 : 0.09,
    );
    $("caption").textContent =
      locked >= 0
        ? "第 " + (locked + 1) + " 边 · 等比放大"
        : "独立笔缘 · 等比显示";
    if (locked < 0) labelEdges($("vector"));
    highlight(locked);
  }
  if (!es.length) {
    $("detail").textContent = r.error;
    $("glyph").innerHTML = svg(bounds, background + outline);
    for (const id of ["vector", "caption", "edgeList"]) $(id).replaceChildren();
    return;
  }
  $("edgeList").innerHTML = es
    .map((e, i) => {
      const flag =
        e.crossEdge ||
        samples(e).some(failures) ||
        e.seam >= 24 ||
        e.seam > e.seamLimit + 0.01;
      const info =
        samples(e).some((m) => m.limits?.length === 1) ||
        e.path.some((cmd) => cmd[0] === "?");
      return (
        '<button style="' +
        paint(i) +
        '" data-edge="' +
        i +
        '"><b>' +
        (i + 1) +
        "</b><strong>" +
        e.role +
        "</strong><span>" +
        describe(e) +
        '</span><small class="' +
        (flag ? "warn" : "") +
        '">' +
        (flag ? "待查" : info ? "证据不足" : number(e.dir) + "°") +
        "</small></button>"
      );
    })
    .join("");
  for (const id of ["vector", "edgeList"]) {
    $(id).onpointerover = (e) => {
      const hit = e.target.closest("[data-edge]");
      if (hit && locked < 0) highlight(+hit.dataset.edge);
    };
    $(id).onpointerleave = () => highlight(locked);
    $(id).onclick = (e) => {
      const hit = e.target.closest("[data-edge]");
      if (hit) {
        locked = locked === +hit.dataset.edge ? -1 : +hit.dataset.edge;
        draw();
      }
    };
  }
  $("reset").onclick = () => {
    locked = -1;
    draw();
  };
  $("median").onchange = $("bg").onchange = draw;
  draw();
}

new ResizeObserver(() => {
  const v = $("vector");
  if (v.querySelector(".numbers")) labelEdges(v);
}).observe($("vector"));
