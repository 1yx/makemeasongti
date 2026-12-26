// Place edge numbers in screen pixels. The drawing stays in font coordinates.
export function labelEdges(root) {
  const svg = root.querySelector("svg");
  if (!svg || root.clientWidth < 80) return;
  const w = root.clientWidth,
    h = root.clientHeight,
    bounds = svg.getBoundingClientRect();
  const placed = [];
  let layer = "";
  for (const [i, edge] of Array.from(
    svg.querySelectorAll("g.edge"),
  ).entries()) {
    const spans = [...edge.querySelectorAll("path.hit")];
    const path = spans.reduce((a, b) =>
      a.getTotalLength() >= b.getTotalLength() ? a : b,
    );
    const mid = path.getTotalLength() / 2,
      matrix = path.getScreenCTM();
    const xy = (d) => path.getPointAtLength(d).matrixTransform(matrix);
    const p = xy(mid),
      q = xy(mid * 1.1),
      x = p.x - bounds.x,
      y = p.y - bounds.y;
    const normal = Math.atan2(q.y - p.y, q.x - p.x) - Math.PI / 2;
    let best = Infinity,
      loc;
    for (let r = 17; r <= 89; r += 8)
      for (let j = 0; j < 24; j++) {
        const a = normal + (j * Math.PI) / 12;
        const px = x + r * Math.cos(a),
          py = y + r * Math.sin(a);
        if (px < 11 || py < 11 || px > w - 11 || py > h - 11) continue;
        const distance = Math.min(
          ...placed.map(([vx, vy]) => Math.hypot(px - vx, py - vy)),
        );
        const score =
          r +
          14 * (1 - Math.cos(a - normal)) +
          100 * Math.max(0, 21 - distance);
        if (score < best) {
          loc = [px, py];
          best = score;
        }
      }
    if (!loc) continue;
    placed.push(loc);
    const [cx, cy] = loc;
    layer +=
      '<g data-edge="' +
      i +
      '" style="' +
      edge.getAttribute("style") +
      '"><line x1="' +
      x +
      '" y1="' +
      y +
      '" x2="' +
      cx +
      '" y2="' +
      cy +
      '" stroke="var(--c)" opacity=".65"/><circle cx="' +
      cx +
      '" cy="' +
      cy +
      '" r="9" stroke="var(--c)" fill="white"/><text x="' +
      cx +
      '" y="' +
      (cy + 3.9) +
      '" text-anchor="middle" font-size="11" font-weight="600" fill="var(--c)">' +
      (i + 1) +
      "</text></g>";
  }
  root.querySelector(".numbers")?.remove();
  root.insertAdjacentHTML(
    "beforeend",
    '<svg class="numbers" aria-hidden="true" viewBox="0 0 ' +
      w +
      " " +
      h +
      '">' +
      layer +
      "</svg>",
  );
}
