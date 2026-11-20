export function applyPixelPatches(paths, patches = []) {
  if (!Array.isArray(patches) || patches.length > 64) throw Error('边缘修正数量无效');
  const next = [...paths], seen = new Set();
  for (const patch of patches) {
    const {stroke, x, y} = patch;
    const key = [stroke, x, y].join(',');
    if (![stroke,x,y].every(Number.isInteger) || stroke<0 || stroke>=paths.length ||
        x<0 || x>=1024 || y<0 || y>=1024 || seen.has(key)) throw Error('边缘修正坐标无效');
    seen.add(key);
    const top = 900-y;
    // evenodd 小方格翻转这个像素的覆盖，保留其余原生曲线。
    next[stroke] = next[stroke].replace(/\s*Z\s*$/, '') +
      ` M ${x} ${top} L ${x+1} ${top} L ${x+1} ${top-1} L ${x} ${top-1} L ${x} ${top} Z`;
  }
  return next;
}
