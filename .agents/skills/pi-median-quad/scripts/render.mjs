import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
const [base, k, out] = process.argv.slice(2);
if (!out || !/^\p{Script=Han}$/u.test(k))
  throw Error("需要批次目录、单字和输出目录");
const song = JSON.parse(
  fs.readFileSync(path.join(base, "glyphs", k + ".json"), "utf8"),
);
const kai = JSON.parse(
  fs
    .readFileSync("vendor/makemeahanzi/graphics.txt", "utf8")
    .split("\n")
    .find((s) => s.includes('"' + k + '"') && JSON.parse(s).character === k) ??
    "null",
);
if (song.char !== k || !kai) throw Error("缺少字形 " + k);
const colors = Array.from(
  { length: 10 },
  (_, i) => `hsl(${i * 36}, 78%, 38%)`,
);
function diagram(lines, bold = false) {
  const pts = lines.flat();
  for (const m of lines)
    if (
      m.length < 2 ||
      !m.every((p) => p.length === 2 && p.every(Number.isFinite))
    )
      throw Error("中线数据不完整");
  const [xs, ys] = [0, 1].map((i) => pts.map((p) => p[i]));
  const w = Math.max(...xs) - Math.min(...xs),
    h = Math.max(...ys) - Math.min(...ys);
  const s = 548 / Math.max(w, h);
  const body = lines
    .map((m, i) => {
      const points = m.map(([x, y]) => [
        310 + (x - Math.min(...xs) - w / 2) * s,
        310 - (y - Math.min(...ys) - h / 2) * s,
      ]);
      const c = bold ? "#15191c" : colors[i % colors.length];
      let result =
        '<polyline points="' +
        points.join(" ") +
        '" fill="none" stroke="' +
        c +
        '" stroke-width="' +
        (bold ? 35 : 5.8) +
        '" stroke-linejoin="round" stroke-linecap="' +
        (bold ? "square" : "butt") +
        '"/>';
      if (bold) return result;
      const [x, y] = points.at(-1),
        [u, v] = points[0];
      const a =
        points
          .slice(0, -1)
          .reverse()
          .find(([p, q]) => Math.hypot(x - p, y - q) > 12) ?? points[0];
      const angle = (Math.atan2(y - a[1], x - a[0]) * 180) / Math.PI;
      return (
        '<g fill="' +
        c +
        '">' +
        result +
        '<circle cx="' +
        u +
        '" cy="' +
        v +
        '" r="5.6"/><path transform="translate(' +
        x +
        " " +
        y +
        ") rotate(" +
        angle +
        ')" d="M 0 0 L -20 -9 L -16 0 L -20 9 Z"/></g>'
      );
    })
    .join("");
  return '<svg viewBox="0 0 620 620">' + body + "</svg>";
}
const b = await chromium.launch();
try {
  const page = await b.newPage({
    viewport: { width: 1400, height: 1460 },
    deviceScaleFactor: 1.25,
  });
  const cell = (title, svg) =>
    "<section><h2>" + title + "</h2>" + svg + "</section>";
  await page.setContent(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;display:grid;grid-template-columns:1fr 1fr;background:#ccd5da;gap:2px}section{background:white;display:grid;place-items:center;height:729px;grid-template-rows:80px 620px}h2{font:600 28px system-ui;letter-spacing:2px;color:#263b46;margin:8px 0 0}svg{width:620px;height:620px}#hei{font:500 580px "Heiti SC";fill:#15191c}</style>' +
      cell("宋体 · 运笔方向", diagram(song.medians)) +
      cell("楷体 · 运笔方向", diagram(kai.medians)) +
      cell("宋体 · 中线加粗", diagram(song.medians, true)) +
      cell(
        "黑体 · 原字",
        '<svg viewBox="0 0 620 620"><text id="hei">' + k + "</text></svg>",
      ),
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    const t = document.querySelector("#hei");
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = '500 580px "Heiti SC"';
    const m = ctx.measureText(t.textContent),
      x = -m.actualBoundingBoxLeft,
      y = -m.actualBoundingBoxAscent,
      w = m.actualBoundingBoxRight - x,
      h = m.actualBoundingBoxDescent - y;
    t.setAttribute(
      "transform",
      "translate(310 310) scale(" +
        580 / Math.max(w, h) +
        ") translate(" +
        (-x - w / 2) +
        " " +
        (-y - h / 2) +
        ")",
    );
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument"),
    { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: "#hei",
    });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  console.log(fonts, song.medians.length, kai.medians.length);
  if (
    !fonts.some((f) =>
      /Heiti ?SC|黑体-简/.test(f.familyName + f.postScriptName),
    )
  )
    throw Error("Heiti SC 不可用");
  fs.mkdirSync(out, { recursive: true });
  await page.screenshot({ path: path.join(out, k + ".png") });
} finally {
  await b.close();
}
