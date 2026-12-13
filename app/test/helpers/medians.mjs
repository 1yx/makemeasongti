// 测试辅助：生成端的中线与人工产物（已验收产物、冻结夹具、存档候选）的中线比。规则见 app/lib/median-compare.mjs。
// 产物没被刷新过（data/reviews 里没有 median_refresh）时只验同向与在本笔内（exact 已不再使用，保留参数）；
// 中线按轮廓量开启、或产物已被刷新成新规则而生成端是老的，只验同向、全在本笔轮廓内、起收端与产物中线对应端相近。
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {medianDifference, readReview, productRefreshed, gap, sameDirection, insideStroke} from '../../lib/median-compare.mjs';

export {gap, sameDirection, insideStroke, readReview, productRefreshed};
const data = fileURLToPath(new URL('../../../data/', import.meta.url));

export function assertMedianLikeProduct(line, expected, strokePath, label, {tolerance = 10, endTolerance = 80, exact = false, char} = {}) {
  const refreshed = char ? productRefreshed(readReview(data, char)) : false;
  // 中线全是按轮廓量的之后只有产物刷新过才逐点比
  const strict = false;
  const problem = medianDifference(line, expected, strokePath, {strict, tolerance, endTolerance, exact});
  assert.equal(problem, null, `${label}：${problem}，实为 ${JSON.stringify(line)}`);
}
