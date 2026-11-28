// 审图页放大窗：按桥端点聚簇取交叉／接点。磨 的横竖交叉带（Q、O 在横顶边的两端）与 鳞 的米交叉四端点必须各自落在同一个窗里。
// 鳞 用冻结的候选（fixtures/lin-9cde-candidate-0589d4fc.json，自动路径 rev 0589d4fc）：落盘候选会随重建变化，生成失败时没有中线。
import test from 'node:test';
import assert from 'node:assert/strict';
import {junctionWindows} from '../../scripts/candidate-inspection/review-page.mjs';
import {read, autoFile, fontFile, root} from '../../scripts/candidate-inspection/lib.mjs';
import path from 'node:path';

const contains = (box, p) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];

test('磨：右木横竖交叉带的 Q 与 O 同在一个放大窗里', () => {
  const candidate = read(autoFile('磨')), input = read(fontFile('磨'));
  const windows = junctionWindows(candidate, input);
  assert.ok(windows.length >= 1 && windows.length <= 6);
  const Q = [717.824, 600.064], O = [776.192, 600.064];
  assert.ok(windows.some(w => contains(w.box, Q) && contains(w.box, O)), JSON.stringify(windows.map(w => w.box)));
  assert.ok(windows.every(w => w.box[2] > w.box[0] && w.box[3] > w.box[1]), '窗的包围盒非退化');
  assert.ok(windows.every(w => w.box[0] >= 0 && w.box[2] <= 1024 && w.box[1] >= 0 && w.box[3] <= 900), '窗不出图');
});

test('鳞：米交叉的四个端点同在一个放大窗里，标题带笔号', () => {
  const candidate = read(path.join(root, 'app/test/fixtures/lin-9cde-candidate-0589d4fc.json')), input = read(fontFile('鳞'));
  const windows = junctionWindows(candidate, input);
  const pts = [[657.408, 636.928], [719.872, 635.904], [602.112, 607.232], [743.424, 607.232]];
  const hit = windows.find(w => pts.every(p => contains(w.box, p)));
  assert.ok(hit, JSON.stringify(windows.map(w => w.box)));
  assert.match(hit.title, /^\d+\S+ × \d+\S+ @\(\d+,\d+\)$/);
  assert.ok(hit.strokes.includes(10) && hit.strokes.includes(11), '窗内出现 11横 与 12竖 的中线点');
});

test('排序与上限：桥多的窗在前，默认最多 6 个', () => {
  const candidate = read(autoFile('麟')), input = read(fontFile('麟'));
  const windows = junctionWindows(candidate, input);
  assert.ok(windows.length <= 6);
  for (let i = 1; i < windows.length; i++) assert.ok(windows[i - 1].bridges >= windows[i].bridges);
});
