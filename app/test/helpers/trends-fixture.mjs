// 走势、取样清单几组测试共用的数据目录：两习月木分各来未大元口国主编纵 的产物（data/reviewed 里没有的用 legacy-strokes.json 里的旧产物）
// 与一律「人工确认过」的验收记录；索引由调用方对着这个目录建。
// 月 2 的产物中线换成按轮廓量的之后归到「直 > 直 > 钩」，测试拿它当横折钩第二个类（「直 > 钩」）的样例，建完索引用 pinYueTwo 钉回去。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {productFile} from './products.mjs';

export const TRENDS_CHARS = Array.from('两习月木分各来未大元口国主编纵');

export function trendsDataDir(root) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-trends-data-'));
  fs.mkdirSync(path.join(dir, 'reviewed')); fs.mkdirSync(path.join(dir, 'reviews'));
  for (const c of TRENDS_CHARS) {
    fs.copyFileSync(productFile(root, c), path.join(dir, 'reviewed', c + '.json'));
    fs.writeFileSync(path.join(dir, 'reviews', c.codePointAt(0).toString(16) + '.json'), JSON.stringify({char: c, decision: 'reviewed_pass', confirmed: true}));
  }
  return dir;
}

export function pinYueTwo(index) {
  const hooks = index.names['横折钩'].sigs, main = hooks['直 > 直 > 钩'], at = main.findIndex(e => e[0] === '月' && e[1] === 2);
  if (at < 0) return false;
  const [entry] = main.splice(at, 1);
  entry[2] = '-90 > 钩';
  hooks['直 > 钩'] = [entry];
  return true;
}
