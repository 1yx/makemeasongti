// 按笔身、起止端和实际输出路径组织可调试的横截面记录。

// ---------- 区域鼓包见证 ----------
// 剖面：每条腿的有效测站（位置、法向、两侧边点、是否在续段里）、端帽长度与产物中线。outlineMedian 返回它，缓存里随中线一起走。
export function buildProfile(legProfiles, caps, out) {
  const r1 = (v) => Math.round(v * 10) / 10;
  return {
    legs: legProfiles.map((leg, j) => ({
      index: j + 1,
      len: Math.round(leg.len),
      straight: leg.straight,
      hook: leg.hook,
      stations: leg.stations.map((s) => ({
        i: s.i,
        p: s.p.map(r1),
        n: s.n.map((v) => Math.round(v * 1000) / 1000),
        outer: s.outer.map(Math.round),
        inner: s.inner.map(Math.round),
        run: s.run,
      })),
    })),
    caps: (caps ?? []).map((c) => ({ side: c.side, len: Math.round(c.len) })),
    out,
  };
}
