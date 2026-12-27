// Coordinates are y-up. A plain 横折 travels right across the top, then
// down. A badly aligned template can point back to the preceding unit.
export function shouldReverse(line, guide, name) {
  const [x, y] = line[0],
    [X, Y] = line.at(-1);
  if (name === "横折" && Math.abs(X - x) > 70 && Math.abs(Y - y) > 70) {
    const right = Math.max(x, X),
      top = Math.max(y, Y);
    if (
      (X - x) * (Y - y) < 0 &&
      line.some(([u, v]) => Math.abs(u - right) < 45 && Math.abs(v - top) < 45)
    )
      return X < x;
  }
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  return (
    dist(line[0], guide[0]) + dist(line.at(-1), guide.at(-1)) >
    dist(line[0], guide.at(-1)) + dist(line.at(-1), guide[0])
  );
}
