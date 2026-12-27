// 五维特征按笔输出。一个槽位测量失败时保留 null，后续笔号不移动。
import { pathToRings } from "./outline-median.mjs";
import { classify, outlineBounds } from "./stroke-classes.mjs";
import {
  strokeEnds,
  verticalHead,
  pieHeadKind,
  verticalHeadSeam,
  horizontalFace,
  flatSeat,
  flushHorizontalHead,
  flushBodyEnd,
  variableStem,
  terminalSeam,
  hookedBarContact,
  horizontalEndCuts,
  risingBarHeadSerif,
  fallingTailCoverage,
  foldedTailCoverage,
} from "./stroke-landmarks.mjs";

import { shaftAngle, describeForm } from "./stroke-forms.mjs";
import {
  inside,
  slantLimit,
  stemTraits,
  flushStem,
  insetCap,
  clippedFoldHead,
  end,
  tailHasSerif,
  yn,
} from "./stroke-contacts.mjs";

// The two sides of a frame meet at one exposed corner. Exclude its own
// turning stroke from the head coverage calculation, but keep other ink.
function contactProfile(shapes, i, path) {
  const { name: n, rings, size } = shapes[i];
  const neighbors = shapes.filter((_, j) => i !== j);
  const [base] = classify([[n, "", 0]], 0, path, size);
  const stem = base === "竖身提";
  if (n === "提" && !base) return null;
  const [a, b] = strokeEnds(n, rings, size, stem);
  const turn = shapes[i + 1];
  const paired =
    n === "竖" &&
    turn?.name.startsWith("横折") &&
    Math.abs(turn.size[0] - size[0] - size[2]) < size[2] * 0.6 &&
    Math.abs(turn.size[1] + turn.size[3] - size[1] - size[3]) < size[2];
  const headNeighbors = paired
    ? neighbors.filter((o) => o !== shapes[i + 1])
    : neighbors;
  const head = end(a, rings, headNeighbors),
    tail = end(b, rings, neighbors);
  const flushHead =
    (n.startsWith("竖") ||
      ["撇", "平撇", "撇折", "撇点", "弯钩"].includes(n)) &&
    flushHorizontalHead(rings, headNeighbors, inside);
  const flatLeft =
    n.startsWith("横") && flushBodyEnd(rings, headNeighbors, 0, -1, a[0]);
  const flatEnd = ["竖", "横折", "撇", "平撇", "横撇", "点"].includes(n)
    ? flushBodyEnd(rings, neighbors, 1, -1, b[0])
    : ["横", "竖折", "撇折", "横折折"].includes(n) &&
      flushBodyEnd(rings, neighbors, 0, 1, b[0]);
  return {
    n,
    base,
    stem,
    rings,
    size,
    head,
    tail,
    neighbors,
    headNeighbors,
    flushHead,
    flatLeft,
    flatEnd,
  };
}

// A curved underside can remain visible even when the top is in contact.
function recordHead(stroke, measurement) {
  if (measurement?.serif === "弧") stroke.flushHead = false;
  return stroke.flushHead ? "无" : (measurement?.serif ?? "无");
}

function stemVector(stroke) {
  const { rings, size, neighbors, headNeighbors, head, tail } = stroke;
  if (flushStem(rings, neighbors)) {
    return ["垂竖", "无", "无", "无", "无"];
  }
  const angle = shaftAngle(rings, size);
  if (Math.abs(angle) >= slantLimit) {
    head.covered = flatSeat(rings, neighbors, true, inside) ?? head.covered;
    tail.covered = flatSeat(rings, neighbors, false, inside) ?? tail.covered;
  }

  const banks = [];
  const variable = variableStem(rings, neighbors, banks);
  let [cap, foot, covered] = stemTraits(
    rings,
    size,
    angle,
    headNeighbors,
    head,
    tail,
    banks,
  );
  if (
    !stroke.flushHead &&
    cap?.serif === "无" &&
    insetCap(rings, size, neighbors)
  ) {
    cap.serif = "直";
    covered = "有";
  }
  return [
    Math.abs(angle) >= slantLimit ? "倾竖" : variable ? "变宽垂竖" : "垂竖",
    recordHead(stroke, cap),
    foot,
    stroke.flushHead ? "无" : covered,
    yn(tail.covered),
  ];
}

function initialVector(stroke, { form, entry }) {
  const {
    n,
    rings,
    size,
    neighbors,
    headNeighbors,
    stem,
    head,
    tail,
    flatEnd,
  } = stroke;
  const [, bottom, , height] = size;
  const cap = n.startsWith("竖") ? verticalHead(rings, size) : null;
  if (cap) {
    const flat = flatSeat(rings, headNeighbors, true, inside);
    head.covered =
      flat ??
      (head.covered || verticalHeadSeam(rings, cap, headNeighbors, inside));
  }
  const plainFold =
    n === "横折" &&
    rings.some((ring) =>
      ring.some(([x, y], j) => {
        const [u, v] = ring[(j + 1) % ring.length];
        return (
          Math.max(x, u) <= size[0] + 0.5 &&
          Math.abs(y - v) >= 16 &&
          Math.abs(y - v) <= 45 &&
          Math.min(y, v) > bottom + height * 0.5
        );
      }),
    );
  const headSerif =
    entry === "serif"
      ? "有"
      : n.startsWith("竖")
        ? recordHead(stroke, cap)
        : yn(
            !plainFold &&
              !["点", "平点", "捺", "平捺"].includes(n) &&
              head.ratio > 1.16 &&
              head.extra > 7,
          );
  const tailSerif = tailHasSerif(n, form, rings, size, tail);
  if (n === "提" && !stem && terminalSeam(rings, neighbors, inside))
    tail.covered = true;
  if (n === "横折" && flatSeat(rings, neighbors, false, inside) !== null)
    tail.covered = true;
  if (n === "撇" || n === "横撇")
    tail.covered =
      fallingTailCoverage(rings, neighbors, inside) ?? tail.covered;
  if (n === "撇折") tail.covered = foldedTailCoverage(rings, neighbors, inside);
  if (n === "横" && form === "齐横") {
    const cuts = horizontalEndCuts(
      rings,
      neighbors,
      inside,
      tailSerif && !flatEnd,
    );
    head.covered ||= cuts.head;
    tail.covered ||= cuts.tail;
  }
  const dims = [
    form,
    headSerif,
    yn(tailSerif),
    yn(head.covered),
    yn(tail.covered),
  ];
  if (
    n === "横" &&
    form === "类似提" &&
    dims[1] === "无" &&
    risingBarHeadSerif(rings)
  )
    dims[1] = "有";
  return dims;
}

// An exposed top bevel and a flush seam can have the same slope.
// The underside and contact with the neighbouring outline distinguish them.
function fallingDetails(stroke, dims) {
  const { n, rings, size, neighbors, headNeighbors } = stroke;
  const [, bottom, width, height] = size;
  const [form] = dims;
  if (n === "撇") {
    const top = horizontalFace(rings, bottom + height, 16);
    const baseFlat = horizontalFace(rings, bottom, 16);
    if (!top && form === "长撇" && insetCap(rings, size, neighbors))
      dims[1] = dims[3] = "有";
    if (top) dims[1] = "无";
    if (top && baseFlat) {
      dims[1] = dims[3] = "无";
    }
    if (baseFlat) dims[4] = "无";
    if (
      !top &&
      form === "短撇" &&
      rings.some((ring) =>
        ring.some(([x, y], j) => {
          const [u, v] = ring[(j + 1) % ring.length];
          return (
            Math.min(y, v) >= bottom + height * 0.6 &&
            Math.min(x, u) > size[0] + width * 0.48 &&
            Math.abs(u - x) >= 2 &&
            Math.abs(v - y) < Math.abs(u - x) * 0.25
          );
        }),
      )
    )
      dims[1] = "有";
  }
  if (
    n === "撇折" &&
    dims[1] === "无" &&
    rings.some((ring) =>
      ring.some(([x, y], j) => {
        const [u, v] = ring[(j + 1) % ring.length];
        if (
          Math.abs(u - x) < 55 ||
          Math.min(y, v) < bottom + 0.74 * height ||
          (v - y) / (u - x) > -0.2 ||
          (v - y) / (u - x) < -0.7
        )
          return false;
        const tip = Math.max(x, u),
          level = Math.min(y, v);
        const length = Math.abs(u - x);
        const edge = ring.filter(
          ([a, b]) =>
            a < tip &&
            a > tip - 0.6 * length &&
            b < level &&
            b > level - 0.3 * length,
        );
        const end = edge.reduce((e, p) => (!e || p[0] < e[0] ? p : e), null);
        if (!end || tip - end[0] < 0.25 * length) return false;
        return edge.some(
          ([a, b]) =>
            level + ((end[1] - level) * (tip - a)) / (tip - end[0]) - b >
            0.025 * length,
        );
      }),
    )
  )
    dims[1] = "有";
  if (
    n === "撇折" &&
    dims[1] === "有" &&
    clippedFoldHead(rings, headNeighbors, bottom + height)
  )
    dims[3] = "有";
}

function endDetails(stroke, dims, description) {
  const { n, rings, size, neighbors, stem, flushHead } = stroke;
  const [, bottom, width, height] = size;
  const { form, isNa, foot } = description;
  if (n.endsWith("钩") && form !== "类似横折")
    dims[2] = yn(form !== "类似横折提");
  if (isNa) dims[2] = yn(foot);
  if (n === "横折钩" && hookedBarContact(rings, neighbors, size, inside))
    dims[3] = "有";
  if (
    n === "竖弯钩" &&
    form === "常规竖弯钩" &&
    rings.some((ring) =>
      ring.some(([x, y], j) => {
        const [u, v] = ring.at(j - 1);
        return (
          Math.min(x, u) >= size[0] + width - 0.05 &&
          Math.abs(y - v) > 20 &&
          Math.max(y, v) < bottom + 0.25 * height
        );
      }),
    )
  )
    dims[2] = "无";
  if (n === "提" && stem) {
    const base = rings.flat().filter(([, y]) => y < bottom + 0.23 * height);
    dims[1] = yn(
      Math.max(...base.map((p) => p[0])) - Math.min(...base.map((p) => p[0])) >
        42,
    );
  }
  if (flushHead) {
    dims[1] = "无";
    if (n.startsWith("竖")) dims[3] = "无";
  }
  if (n === "撇" && dims[1] === "有") dims[1] = pieHeadKind(rings, size);
}

function featureVector(shapes, i, stroke) {
  if (stroke.n === "竖") return stemVector(stroke);
  const description = describeForm(shapes, i, stroke.base);
  if (!description) return null;
  const dims = initialVector(stroke, description);
  fallingDetails(stroke, dims);
  endDetails(stroke, dims, description);
  return dims;
}

export function measureStrokes({
  paths,
  names,
  bounds = paths.map(outlineBounds),
}) {
  if (paths.length !== names.length || bounds.length !== paths.length)
    throw new RangeError("One name and bounding box per stroke required");
  const shapes = paths.map((path, i) => ({
    rings: pathToRings(path),
    size: bounds[i],
    name: names[i],
  }));
  const flatEnds = paths.map(() => [false, false]);
  const vectors = paths.map((path, i) => {
    const stroke = contactProfile(shapes, i, path);
    if (!stroke) return null;
    const dims = featureVector(shapes, i, stroke);
    if (!dims) return null;
    const flatStart = stroke.flatLeft || stroke.flushHead;
    if (flatStart) dims[1] = "无";
    if (stroke.flatEnd) dims[2] = "无";
    flatEnds[i] = [!!flatStart, !!stroke.flatEnd];
    return dims;
  });
  return { vectors, flatEnds };
}
