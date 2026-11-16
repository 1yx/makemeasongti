// 墙分隔模板：围栏+井字格之后，内横/竖与外框壁接触点加隔离桥（田模式）。
// 内横到达左右壁 → 壁 x 位置加竖桥；内竖到达上/下壁 → 壁 y 位置加横桥。
import {extract, endpointsFor} from '../bridge-core.mjs';
import {bridgeKey} from './shared.mjs';

export function apply(input, bridges, entry, result, enclosureBridges) {
  if (result.raw.length !== entry.count || result.medians.some(m => !m)) return null;
  const seq = entry.sequence;
  // 仅包围结构（竖…横折…横）才可能有内壁接触
  if (seq.length < 3 || seq[0][0] !== '竖' || seq[1][0] !== '横折' || seq[seq.length - 1][0] !== '横') return null;
  // 需要围栏桥的壁位置信息
  if (!enclosureBridges || enclosureBridges.length < 3) return null;

  // 从围栏桥推断壁位置（x 和 y 的极值）
  const encPts = enclosureBridges.flat();
  const wallLeft = Math.min(...encPts.map(p => p[0]));
  const wallRight = Math.max(...encPts.map(p => p[0]));
  const wallBottom = Math.min(...encPts.map(p => p[1]));
  const wallTop = Math.max(...encPts.map(p => p[1]));

  // 找内部笔画（非围栏笔画）的中线位置
  const internal = [];
  for (let i = 0; i < entry.count; i++) {
    const feat = seq[i]?.[0] || '';
    if (i === 0 || i === 1 || i === entry.count - 1) continue; // 围栏笔画
    const m = result.medians[i] || result.glyph?.medians?.[i];
    if (!m) continue;
    const xs = m.map(p => p[0]), ys = m.map(p => p[1]);
    internal.push({
      idx: i, feat,
      xMin: Math.min(...xs), xMax: Math.max(...xs),
      yMin: Math.min(...ys), yMax: Math.max(...ys),
      isHorizontal: feat === '横',
      isVertical: feat.startsWith('竖'),
    });
  }

  // 生成墙分隔桥
  const {endpoints} = endpointsFor(input);
  const corners = endpoints.filter(e => e.corner);
  const newBridges = [];
  const existing = new Set(bridges.map(bridgeKey));

  // 找壁附近的端点对（竖桥：同 x，y 差 20-40）
  const findVerticalPair = (targetX, targetY) => {
    const near = corners.filter(e =>
      Math.abs(e.point[0] - targetX) < 30 && Math.abs(e.point[1] - targetY) < 50);
    near.sort((a, b) => b.point[1] - a.point[1]);
    for (let i = 0; i < near.length - 1; i++) {
      const dy = near[i].point[1] - near[i + 1].point[1];
      const dx = Math.abs(near[i].point[0] - near[i + 1].point[0]);
      if (dy >= 20 && dy <= 40 && dx < 10) return [near[i].point, near[i + 1].point];
    }
    return null;
  };
  // 找壁附近的端点对（横桥：同 y，x 差 40-80）
  const findHorizontalPair = (targetX, targetY) => {
    const near = corners.filter(e =>
      Math.abs(e.point[0] - targetX) < 60 && Math.abs(e.point[1] - targetY) < 30);
    near.sort((a, b) => a.point[0] - b.point[0]);
    for (let i = 0; i < near.length - 1; i++) {
      const dx = near[i + 1].point[0] - near[i].point[0];
      const dy = Math.abs(near[i].point[1] - near[i + 1].point[1]);
      if (dx >= 40 && dx <= 80 && dy < 10) return [near[i].point, near[i + 1].point];
    }
    return null;
  };

  for (const stroke of internal) {
    if (stroke.isHorizontal) {
      // 内横到达左右壁：加竖桥
      const yMid = (stroke.yMin + stroke.yMax) / 2;
      if (stroke.xMin < wallLeft + 80) {
        const pair = findVerticalPair(wallLeft, yMid);
        if (pair && !existing.has(bridgeKey(pair))) { newBridges.push(pair); existing.add(bridgeKey(pair)); }
      }
      if (stroke.xMax > wallRight - 80) {
        const pair = findVerticalPair(wallRight, yMid);
        if (pair && !existing.has(bridgeKey(pair))) { newBridges.push(pair); existing.add(bridgeKey(pair)); }
      }
    }
    if (stroke.isVertical) {
      // 内竖到达上下壁：加横桥
      const xMid = (stroke.xMin + stroke.xMax) / 2;
      if (stroke.yMax > wallTop - 80) {
        const pair = findHorizontalPair(xMid, wallTop);
        if (pair && !existing.has(bridgeKey(pair))) { newBridges.push(pair); existing.add(bridgeKey(pair)); }
      }
      if (stroke.yMin < wallBottom + 80) {
        const pair = findHorizontalPair(xMid, wallBottom);
        if (pair && !existing.has(bridgeKey(pair))) { newBridges.push(pair); existing.add(bridgeKey(pair)); }
      }
    }
  }

  if (!newBridges.length) return null;
  const combined = [...bridges, ...newBridges];
  try {
    const refined = extract({...input, preserve_bridges: []}, combined);
    if (refined.raw.length !== entry.count || refined.medians.some(m => !m)) return null;
    return {bridges: combined, result: refined};
  } catch { return null; }
}
