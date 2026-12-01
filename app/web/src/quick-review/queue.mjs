// 快速审查的队列规则（纯函数，页面与测试共用）。
export const PAGE = 20;
export const imageUrl = code => `/api/quick-review/image/${code}.png`;

// charList 只按顺序排列字，不带分隔符（与审查页一致）。给了字表就只保留其中有审图页的字、按字表顺序排列，并报出缺图的字。
export function selectQueue(images, charList) {
  const chars = [...new Set([...(charList || '')])];
  if (!chars.length) return {images, missing: []};
  const byChar = new Map(images.map(image => [image.char, image]));
  const selected = [], missing = [];
  for (const char of chars) {
    if (byChar.has(char)) selected.push(byChar.get(char));
    else missing.push(char);
  }
  return {images: selected, missing};
}

// 起始位置：char → 该字（不在队列里则忽略）；page → 该页首张；都没给 → 第一张未判的（全部判过则第一张）。
export function startIndex(images, reviews, {char, page} = {}) {
  if (char) {
    const at = images.findIndex(image => image.char === char);
    if (at >= 0) return at;
  }
  const last = Math.max(0, images.length - 1), n = Number(page);
  if (Number.isSafeInteger(n) && n > 0) return Math.min(last, (n - 1) * PAGE);
  const unjudged = images.findIndex(image => !reviews[image.char]);
  return unjudged >= 0 ? unjudged : 0;
}
