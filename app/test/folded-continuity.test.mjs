import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { generate } from '../lib/production-core.mjs';
import { containsPoint } from '../lib/bridges/crossing-bands.mjs';
import { distance, resample } from '../lib/bridges/shared.mjs';
import { ctx, candidates } from '../../scripts/candidate-inspection/lib.mjs';

// 两份来源模板冻结自 ca54c094 的坡和豫，含端点所属的轮廓。目标始终从字体生成。
const templates = JSON.parse(fs.readFileSync(new URL('./fixtures/folded-contour-templates.json', import.meta.url)));
const samples = {
  玻: [
    [5, [560, 676], [900, 666], [853, 550]],
    [6, [455, 615]],
    [8, [565, 441], [850, 432], [740, 184]]
  ],
  懈: [
    [4, [412, 745], [304, 510]],
    [5, [483, 738], [555, 732], [501, 600]],
    [7, [417, 562], [588, 559], [597, 160], [530, -23]],
    [6, [360, 390]]
  ],
  象: [
    [2, [421, 744], [661, 741], [552, 643]],
    [4, [354, 616], [818, 609], [825, 477]],
    [3, [216, 552]]
  ],
  警: [
    [2, [200, 797]],
    [4, [162, 690], [100, 585]],
    [5, [226, 657], [469, 652], [454, 504], [381, 454]],
    [10, [701, 722]],
    [11, [843, 678]],
    [17, [263, 45]],
    [18, [389, 90], [747, 92], [750, -30]]
  ]
};
for (const [char, rows] of Object.entries(samples)) {
  test(char + ' 折笔转角和邻笔按最终播放槽位与书写方向核对', async () => {
    const out = generate(
      await candidates.inputFor(char),
      candidates.entry(char),
      ctx.catalog.models,
      null,
      null,
      candidates.referenceFor(char),
      templates[char] ? [templates[char]] : []
    );
    assert.equal(out.raw.length, out.expected_count);
    if (templates[char]) assert.ok(out.component_templates.some((t) => t.sha256 === templates[char].sha256));
    for (const [stroke, ...points] of rows) {
      const line = resample(out.glyph.medians[stroke - 1]);
      let prev = -1;
      for (const p of points) {
        const owners = out.glyph.strokes.flatMap((path, i) => (containsPoint(path, p) ? [i + 1] : []));
        assert.deepEqual(owners, [stroke], char + ' ' + p);
        const ds = line.map((q) => distance(p, q)),
          index = ds.indexOf(Math.min(...ds));
        assert.ok(
          ds[index] < 48 && index > prev,
          char + ' 笔 ' + stroke + ' 中线经过 ' + p + '，采样位置 ' + index
        );
        prev = index;
      }
    }
  });
}
