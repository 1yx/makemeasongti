// 测试用的已验收产物：fixtures/legacy-strokes.json 里存了旧产物的字一律用存的那份（冻结的夹具——走势、取样清单、画板几组测试的期望
// 是对着那一版的切分和中线写的，产物跟着复看、按需刷新走了期望就不成立）；没存的才用 data/reviewed 里现行的产物。
// 两、鳢、廖 的旧产物来自 2026-12-13 撤回重建前的备份（data/tmp/retract-full-20261213/）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let legacy = null, tmp = null;
export function productFile(root, char) {
  legacy ??= JSON.parse(fs.readFileSync(new URL('../fixtures/legacy-strokes.json', import.meta.url), 'utf8'));
  const product = legacy.products?.[char];
  if (product) {
    tmp ??= fs.mkdtempSync(path.join(os.tmpdir(), 'songti-legacy-products-'));
    const file = path.join(tmp, char + '.json');
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(product));
    return file;
  }
  const live = path.join(root, 'data/reviewed', char + '.json');
  if (fs.existsSync(live)) return live;
  throw new Error(`${char} 没有已验收产物，legacy-strokes.json 里也没有存旧产物`);
}
