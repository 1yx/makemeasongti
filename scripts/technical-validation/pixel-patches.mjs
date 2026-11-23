export function applyPixelPatches(paths, patches = []) {
  if (!Array.isArray(patches) || patches.length > 64) throw Error('边缘修正数量无效');
  const next = [...paths], seen = new Set();
  for (const patch of patches) {
    const {stroke, x, y} = patch;
    const key = [stroke, x, y].join(',');
    if (![stroke,x,y].every(Number.isInteger) || stroke<0 || stroke>=paths.length ||
        x<0 || x>=1024 || y<0 || y>=1024 || seen.has(key)) throw Error('边缘修正坐标无效');
    seen.add(key);
    const cells=patch.cells;
    if(cells!==undefined&&(!Number.isInteger(cells)||cells<1||cells>65535))throw Error('边缘子像素掩码无效');
    const size=cells===undefined?1:4,step=1/size;
    let path=next[stroke].replace(/\s*Z\s*$/, '');
    for(let i=0;i<size*size;i++){
      if(cells!==undefined&&!(cells&(1<<i)))continue;
      const left=x+i%size*step,top=900-y-Math.floor(i/size)*step;
      path+=` M ${left} ${top} L ${left+step} ${top} L ${left+step} ${top-step} L ${left} ${top-step} L ${left} ${top}`;
    }
    next[stroke]=path+' Z';
  }
  return next;
}
