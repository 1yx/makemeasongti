import assert from 'node:assert/strict';
import test from 'node:test';
import { generate } from '../lib/production-core.mjs';
import { containsPoint } from '../lib/bridges/crossing-bands.mjs';
import { distance } from '../lib/bridges/shared.mjs';
import { outlineMediansOn } from './helpers/medians.mjs';
import { candidates, ctx } from '../../scripts/candidate-inspection/lib.mjs';

// Endpoints of the affected strokes, transcribed from the reviewed playback.
// The three horizontal strokes of 钅 follow the common top-to-bottom order.
// 起收点按中线规则（OpenSpec recompute-medians-from-outline：横竖贴正、从笔身顶端中心起笔、撇折按两腿量）记，容差 12；
// 用例本意是折角、相邻笔与书写方向不被无同字模板的默认路径改动，坐标只是回归钉。
const strokesTraced = {
  庐: [
    [2, 210, 698, 979, 711],
    [3, 140, 752, 43, -67],
    [5, 395, 497, 793, 230]
  ],
  蜇: [
    [4, 946, 788, 599, 744],
    [5, 602, 770, 400, 389],
    [9, 265, 299, 774, 125]
  ],
  煮: [
    [4, 890, 797, 45, 330],
    [5, 270, 498, 270, 146]
  ],
  铁: [
    [7, 519, 597, 947, 608],
    [8, 428, 365, 979, 355],
    [9, 758, 841, 367, -63],
    [10, 711, 334, 989, -15]
  ],
  锡: [
    [3, 122, 515, 414, 524],
    [4, 49, 361, 444, 353],
    [6, 488, 819, 488, 430],
    [10, 624, 435, 385, 207]
  ],
  犀: [
    [1, 230, 775, 836, 604],
    [6, 311, 346, 549, 476],
    [7, 883, 542, 686, 479],
    [8, 627, 482, 871, 363]
  ],
  屡: [
    [1, 221, 772, 840, 588],
    [2, 221, 640, 827, 640],
    [6, 259, 455, 955, 445],
    [8, 545, 424, 235, 261],
    [10, 619, 254, 917, -61]
  ],
  庞: [
    [2, 214, 695, 976, 707],
    [3, 146, 748, 51, -76],
    [5, 523, 647, 157, -65],
    [6, 596, 453, 934, 107],
    [7, 892, 373, 367, -30]
  ],
  瘸: [[5, 78, 201, 184, 397]]
};
// 中线按轮廓量开启时用新中线的起收点（strokesOutline），关闭时用上表（追踪中线）。撇的起点是笔身中线反向延长与头顶边的交点（起笔定法，design D15），比端帽中点偏左十几个单位。
const strokesOutline = {
  庐: [
    [2, 209, 710, 986, 710],
    [3, 174, 741, 43, -75],
    [5, 395, 510, 821, 229]
  ],
  蜇: [
    [4, 916, 819, 603, 756],
    [5, 567, 782, 397, 381],
    [9, 261, 308, 774, 121]
  ],
  煮: [
    [4, 852, 821, 41, 324],
    [5, 298, 489, 298, 142]
  ],
  铁: [
    [7, 730, 609, 954, 605],
    [8, 520, 608, 660, 609],
    [9, 696, 850, 365, -71],
    [10, 427, 356, 642, 356]
  ],
  锡: [
    [3, 115, 518, 421, 520],
    [4, 47, 352, 452, 352],
    [6, 515, 809, 515, 426],
    [10, 588, 450, 385, 201]
  ],
  犀: [
    [1, 230, 787, 836, 600],
    [6, 291, 374, 554, 468],
    [7, 854, 566, 697, 476],
    [8, 623, 476, 889, 358]
  ],
  屡: [
    [1, 220, 784, 867, 588],
    [2, 214, 632, 833, 632],
    [6, 257, 445, 964, 445],
    [8, 551, 419, 233, 254],
    [10, 572, 280, 932, -61]
  ],
  庞: [
    [2, 213, 707, 984, 707],
    [3, 179, 737, 43, -78],
    [5, 462, 655, 156, -73],
    [6, 622, 458, 934, 113],
    [7, 855, 393, 364, -37]
  ],
  瘸: [[5, 56, 233, 189, 386]]
};
const strokes = outlineMediansOn() ? strokesOutline : strokesTraced;
for (const [char, expected] of Object.entries(strokes)) {
  test(char + ' 无同字模板或草稿时保留折角、相邻笔和书写方向', async () => {
    const out = generate(
      await candidates.inputFor(char),
      candidates.entry(char),
      ctx.catalog.models,
      null,
      candidates.confirmedBi(),
      candidates.referenceFor(char),
      candidates.automaticComponentsFor(char).filter((t) => t.char !== char)
    );
    assert.equal(out.raw.length, out.expected_count);
    for (const [slot, x, y, endX, endY] of expected) {
      const line = out.glyph.medians[slot - 1];
      assert.ok(
        distance(line[0], [x, y]) < 12 && distance(line.at(-1), [endX, endY]) < 12,
        char + ' 第 ' + slot + ' 笔'
      );
    }
    if (char === '煮') {
      const owners = out.glyph.strokes.flatMap((s, i) => (containsPoint(s, [284, 468]) ? [i + 1] : []));
      assert.deepEqual(owners, [5]);
    }
    if (char === '瘸')
      assert.ok(out.glyph.medians[4].slice(1, -1).every((p) => containsPoint(out.glyph.strokes[4], p)));
  });
}
