// 测试用的已验收产物：data/reviewed 里在就用它；被撤回重建、进了复看队列而没了的，用 fixtures/legacy-strokes.json 里存的旧产物（写到临时文件）。
// 走势、画板几组测试拿 两、亨 这些字的产物搭隔离数据目录，产物跟着复看队列走会让测试随数据变红。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let legacy = null, tmp = null;
export function productFile(root, char) {
  const live = path.join(root, 'data/reviewed', char + '.json');
  if (fs.existsSync(live)) return live;
  legacy ??= JSON.parse(fs.readFileSync(new URL('../fixtures/legacy-strokes.json', import.meta.url), 'utf8'));
  const product = legacy.products?.[char];
  if (!product) throw new Error(`${char} 没有已验收产物，legacy-strokes.json 里也没有存旧产物`);
  tmp ??= fs.mkdtempSync(path.join(os.tmpdir(), 'songti-legacy-products-'));
  const file = path.join(tmp, char + '.json');
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(product));
  return file;
}
