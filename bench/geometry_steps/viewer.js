import { mount } from "./diagram.js";
const $ = (id) => document.getElementById(id),
  fmt = (n) => n.toLocaleString("zh-CN");
const cache = new Map();
let data,
  groups,
  group,
  rows,
  shown,
  position,
  rev = 0;
const idOf = (g) => [g.name, ...g.five].join("-");
const keyOf = (r) => r[0] + "-" + r[1];
function error(e) {
  $("error").textContent = e.message;
}
async function load(file) {
  const id = "edges/" + file + ".json";
  if (!cache.has(id)) {
    if (cache.size > 20) cache.delete(cache.keys().next().value);
    const p = fetch(id + "?v=" + encodeURIComponent(data?.updated || ""), {
      cache: "no-cache",
    })
      .then((response) => {
        if (!response.ok)
          throw Error("未能读取 " + id + "，请先生成拆边数据。");
        return response.json();
      })
      .catch((e) => {
        cache.delete(id);
        throw e;
      });
    cache.set(id, p);
  }
  return cache.get(id);
}
async function glyph(char) {
  if (!Object.hasOwn(data.chars, char))
    throw Error(
      data.missing.includes(char)
        ? "该字没有落盘成稿，暂时无法拆边。"
        : "当前字表中没有该字。",
    );
  const i = data.chars[char],
    doc = (await load(Math.floor(i / data.batch)))[i % data.batch];
  if (doc.char !== char) throw Error("成稿目录已更新，请刷新页面。");
  return doc;
}
function init() {
  const names = new Map(),
    total = groups.reduce((n, g) => n + g.total, 0);
  for (const g of groups) names.set(g.name, (names.get(g.name) || 0) + g.total);
  $("summary").textContent =
    names.size +
    " 种笔名　" +
    groups.length +
    " 组五维　" +
    fmt(Object.keys(data.chars).length) +
    " 字　" +
    fmt(total) +
    " 笔　" +
    fmt(data.totals["总边数"]) +
    " 条边";
  $("names").innerHTML = [...names]
    .sort((a, b) => b[1] - a[1])
    .map(
      ([n, t]) =>
        '<button data-name="' +
        n +
        '">' +
        n +
        " <small>" +
        fmt(t) +
        "</small></button>",
    )
    .join("");
  $("footer").textContent =
    data.snapshot + "　生成于 " + data.updated + "　仅供复核，未改变生产判定。";
  $("method").innerHTML =
    "<p>从已落盘的单笔轮廓、中线和宋体原字出发，按真实切线折角和直弧过渡拆边。横从上缘开始，其余从起笔顺行侧开始。角度以向右为 0°，逆时针为正。弓高比为整条边到弦的最大垂距除以弦长。颜色对应下方边号。</p>" +
    "<p>只用通过稿归纳，排除目标整字、已登记的字体缺陷、对应版本的人工驳回和重复三角墨区。按相同笔名、五维、边数和边序分别统计。有足够弧形样本时，单独从曲线归纳弓高比。方向看四分位区间两侧，弓高比及切线转角看上侧，均向外延伸 3 倍四分位距。少于 " +
    data.min +
    " 个参考字时不推定上限。横画保留专门的直边、回收弧和第③边规则，微弧上限 " +
    (data.cap * 100).toFixed(3) +
    "%。</p>" +
    "<p>覆盖需有反向共边证据，只比较露出的连续段。对向笔缘均进入同一邻笔且能在交区内连通时保留交叉。接缝急转和三角重叠单独提示。方向、弧度或角度超出参考范围只代表疑点，不直接判错。</p>" +
    "<p>通过稿 " +
    fmt(data.totals["通过稿笔数"]) +
    " 笔，其他落盘稿 " +
    fmt(total - data.totals["通过稿笔数"]) +
    " 笔。" +
    data.missing.length +
    " 字没有落盘成稿，未计入拆边统计。</p><p>" +
    data.missing.join(" ") +
    "</p>";
}
function navigate(id) {
  if (decodeURIComponent(location.hash.slice(1)) === id) route();
  else location.hash = encodeURIComponent(id);
}
function controls() {
  const g = groups[group],
    list = groups.filter((h) => h.name === g.name);
  for (const b of $("names").children)
    b.classList.toggle("on", b.dataset.name === g.name);
  $("name").textContent = g.name;
  $("totals").textContent =
    list.length + " 组 · " + fmt(list.reduce((n, h) => n + h.total, 0)) + " 笔";
  $("groups").innerHTML = list
    .map(
      (h) =>
        '<button data-group="' +
        groups.indexOf(h) +
        '" class="' +
        (g === h ? "on" : "") +
        '"><strong>' +
        h.five[0] +
        "</strong>" +
        h.five
          .slice(1)
          .map(
            (x, j) =>
              '<span class="' +
              (x === "无" ? "" : j < 2 ? "positive" : "cover") +
              '">' +
              x +
              "</span>",
          )
          .join("") +
        "<small>" +
        fmt(h.total) +
        "</small></button>",
    )
    .join("");
  const side = $("groups").parentElement,
    b = $("groups").querySelector(".on");
  if (
    b.offsetTop < side.scrollTop ||
    b.offsetTop + b.offsetHeight > side.scrollTop + side.clientHeight
  )
    side.scrollTop = Math.max(0, b.offsetTop - side.clientHeight / 2);
  $("title").textContent = g.name + "　" + g.five.join(" · ");
  $("legacy").hidden = g.name !== "横";
  $("legacy").href = "horizontal.html#" + idOf(g);
  const common = Object.entries(g.counts).sort((a, b) => b[1] - a[1])[0];
  $("hist").textContent =
    "共 " +
    fmt(g.total) +
    " 笔，来自通过稿 " +
    fmt(g.passed) +
    " 笔。最常见为 " +
    common[0] +
    " 边（" +
    fmt(common[1]) +
    " 笔）。" +
    (!g.passed ? "本组尚无通过稿可供归纳。" : "");
  const counts = {};
  for (const item of rows)
    for (const reason of item[6]) counts[reason] = (counts[reason] || 0) + 1;
  function menu(id, title, hist, unit = "") {
    $(id).innerHTML =
      '<option value="">' +
      title +
      "</option>" +
      Object.entries(hist)
        .sort((a, b) => b[1] - a[1])
        .map(
          ([v, n]) =>
            '<option value="' +
            v +
            '">' +
            v +
            unit +
            " · " +
            fmt(n) +
            "</option>",
        )
        .join("");
  }
  menu("count", "全部边数", g.counts, " 边");
  menu("state", "全部诊断", g.states);
  menu("reason", "各类原因", counts);
  $("scope").value = "";
}
async function enter(i, selected) {
  const token = ++rev,
    items = await load("g" + i);
  if (token !== rev) return;
  group = i;
  rows = items;
  controls();
  filter(selected || keyOf(rows[groups[i].best]));
}
function filter(selected) {
  const scope = $("scope").value,
    n = $("count").value,
    state = $("state").value,
    reason = $("reason").value;
  shown = rows.filter(
    (r) =>
      (!scope || (scope === "other" ? r[5] !== "通过" : r[5] === scope)) &&
      (!n || +n === r[2]) &&
      (!state || r[3] === state) &&
      (!reason || r[6].includes(reason)),
  );
  choose(
    Math.max(
      0,
      shown.findIndex((r) => keyOf(r) === selected),
    ),
  ).catch(error);
}
async function choose(i) {
  const token = ++rev;
  position = i;
  $("error").textContent = "";
  $("prev").disabled = i <= 0;
  $("next").disabled = i >= shown.length - 1;
  $("sample").hidden = true;
  $("position").textContent = shown.length
    ? fmt(i + 1) + " / " + fmt(shown.length)
    : "没有符合条件的笔画";
  const first = Math.max(0, Math.min(i - 18, shown.length - 42));
  $("choices").innerHTML = shown
    .slice(first, first + 42)
    .map(
      (r, j) =>
        '<button data-i="' +
        (first + j) +
        '" class="' +
        (i === first + j ? "on" : r[3] === "几何疑点" ? "warn" : "") +
        '">' +
        keyOf(r) +
        "</button>",
    )
    .join("");
  if (!shown.length) return;
  const active = $("choices").querySelector(".on");
  $("choices").scrollTop =
    active.offsetTop - $("choices").firstElementChild.offsetTop - 28;
  const row = shown[i],
    doc = await glyph(row[0]);
  if (token !== rev) return;
  if (idOf(doc.strokes[row[1] - 1]) !== idOf(groups[group]))
    throw Error("样本与目录不一致，请刷新。");
  $("sample").hidden = false;
  mount(doc, row[1]);
  history.replaceState(null, "", "#" + keyOf(row));
}
async function route() {
  try {
    const hash = decodeURIComponent(location.hash.slice(1));
    if (!hash) return await enter(0);
    const i = groups.findIndex((g) => idOf(g) === hash || g.name === hash);
    if (i >= 0) return await enter(i);
    const match = hash.match(/^(.)(?:-?(\d+))?$/u);
    if (!match) throw Error("请输入一个字或字加笔号，例如 侯-7。");
    const [, char, n = "1"] = match,
      token = ++rev,
      doc = await glyph(char);
    if (token !== rev) return;
    const target = doc.strokes[Number(n) - 1];
    if (!target) throw Error("该字共有 " + doc.strokes.length + " 笔。");
    await enter(
      groups.findIndex((g) => idOf(g) === idOf(target)),
      char + "-" + Number(n),
    );
  } catch (e) {
    error(e);
  }
}
$("find").onsubmit = (e) => {
  e.preventDefault();
  navigate($("query").value.trim().replace(/\s/g, ""));
};
$("groups").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) navigate(idOf(groups[+b.dataset.group]));
};
$("names").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) navigate(b.dataset.name);
};
$("choices").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) choose(+b.dataset.i).catch(error);
};
$("representative").onclick = () => enter(group).catch(error);
for (const id of ["scope", "state", "count", "reason"])
  $(id).onchange = () => filter();
$("prev").onclick = () => choose(position - 1).catch(error);
$("next").onclick = () => choose(position + 1).catch(error);
document.addEventListener("keydown", (e) => {
  if (
    e.target.matches("input,textarea,select") ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    !shown
  )
    return;
  if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
    e.preventDefault();
    $(e.key === "ArrowLeft" ? "prev" : "next").click();
  }
});
try {
  data = await load("index");
  groups = data.groups;
  init();
  window.addEventListener("hashchange", route);
  await route();
} catch (e) {
  error(e);
}
