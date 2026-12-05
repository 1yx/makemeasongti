import assert from 'node:assert/strict';
import {refineCorrespondence} from '../lib/bridges/stroke-correspondence.mjs';
import test from 'node:test';
import { generate } from '../lib/production-core.mjs';
import { containsPoint } from '../lib/bridges/crossing-bands.mjs';
import { distance, resample } from '../lib/bridges/shared.mjs';
import { candidates, ctx } from '../../scripts/candidate-inspection/lib.mjs';

const lines=[[[0,0],[90,0]],[[0,120],[90,120]],[[20,60],[20,0]]];
const guide=[lines[0],lines[1],[[800,900],[800,400]]];
const sequence=[['横'],['横'],['竖']];
// An unrelated bad vertical must neither veto the swap nor be reversed.
const swapped=refineCorrespondence([1,0,2],[true,true,true],lines,guide,sequence);
assert.deepEqual(swapped,{order:[0,1,2],reversed:[false,false,true]});
// Ambiguous near-coincident strokes keep their existing correspondence.
const near=lines.map((line,i)=>i!==1?line:line.map(([x,y])=>[x,y-115]));
assert.deepEqual(refineCorrespondence([1,0,2],[false,false,true],near,near,sequence),
 {order:[1,0,2],reversed:[false,false,true]});


// 同一笔内的探点按播放方向排列。特别检查横撇先到右端，再下行进入撇身。
const slotProbes = {
  唐: [
    [2, [330,713], [805,712]],
    [3, [190,695], [175,236]],
    [4, [320,576], [800,580], [799,375]],
    [7, [549,624], [549,375]]
  ],
  质: [
    [5, [345, 410], [345, 160]],
    [6, [440, 440], [812, 438], [830, 180]]
  ],
  摊: [
    [4, [335, 678], [474, 678], [456, 490], [335, 125]],
    [5, [462, 277], [496, 153]],
    [6, [650, 796], [550, 514]],
    [7, [602, 500], [602, 85]],
    [8, [770, 798], [799, 730]],
    [9, [667, 637], [870, 640]],
    [10, [667, 440], [870, 450]],
    [11, [667, 244], [870, 250]],
    [12, [782, 575], [782, 125]],
    [13, [667, 13], [870, 22]]
  ],
  遣: [
    [1, [395, 740], [395, 645]],
    [2, [455, 762], [837, 762], [843, 650]],
    [3, [475, 650], [774, 650]],
    [4, [619, 817], [619, 590]],
    [5, [340, 550], [890, 560]],
    [6, [427, 425], [427, 80]],
    [7, [488, 458], [817, 458], [823, 338]],
    [8, [486, 340], [756, 340]],
    [9, [488, 238], [852, 240], [856, 100]],
    [10, [486, 108], [790, 108]],
    [11, [148, 805], [223, 687]],
    [12, [76, 482], [208, 487], [211, 158]],
    [13, [220, 98], [485, -14], [887, -22]]
  ]
};
for (const [char, rows] of Object.entries(slotProbes)) {
  test(char + ' 无草稿生成后的槽位、转折与方向', async () => {
    const out = generate(
      await candidates.inputFor(char),
      candidates.entry(char),
      ctx.catalog.models,
      null,
      null,
      candidates.referenceFor(char)
    );
    assert.equal(out.raw.length, out.expected_count);
    for (const [slot, ...points] of rows) {
      const line = resample(out.glyph.medians[slot - 1], 128);
      let previous = -1;
      for (const p of points) {
        const context = char + ' 第' + slot + '笔 ' + p;
        assert.deepEqual(
          out.glyph.strokes.flatMap((path, i) => (containsPoint(path, p) ? [i + 1] : [])),
          [slot],
          context
        );
        const distances = line.map((q) => distance(p, q)),
          nearest = distances.indexOf(Math.min(...distances));
        assert.ok(nearest > previous && distances[nearest] < 32, context);
        previous = nearest;
      }
    }
  });
}
