import fs from 'node:fs';
import {Repertoire} from '../../app/lib/repertoire.mjs';

const root = new URL('../../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), 'utf8');
const chars = [...read('scripts/data-validation/count-mismatches.txt')].filter(char => char.trim());
const repertoire = new Repertoire(fs.readFileSync(new URL('vendor/hanzi-chai-repertoire/repertoire.json.deflate', root)));
const tiers = [1, 2, 3].map(tier => new Set(read(`vendor/gsc/gsc_tier_${tier}.txt`).trim().split(/\s+/)));
const [header, ...lines] = read('vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv').replace(/^\ufeff/, '').trimEnd().split(/\r?\n/);
const columns = header.split('\t');
const tsv = new Map(lines.map(line => {
  const cells = line.split('\t');
  return [cells[columns.indexOf('汉字')], cells];
}));
const round = (x, digits) => Number(x.toFixed(digits));
const vector = ([x, y], [a, b]) => [a - x, b - y];
const norm = v => Math.hypot(...v);
const distance = (a, b) => norm(vector(a, b));

const rows = chars.map(char => {
  const medians = JSON.parse(read(`vendor/makemeahanzi-medians/${char}.json`)).medians;
  const features = repertoire.expand(char).map(([feature]) => feature);
  const expected = tsv.get(char);
  const tsvCount = Number(expected[columns.indexOf('笔画数')]);
  const delta = medians.length - tsvCount;
  const continuations = [];
  for (const [i, a] of medians.entries()) {
    for (let j = i + 1; j < medians.length; j++) {
      const b = medians[j];
      for (const [head, tail, label] of [[a[0], b.at(-1), `${j}末→${i}头`], [a.at(-1), b[0], `${i}末→${j}头`]]) {
        const gap = distance(head, tail);
        if (gap > 12) continue;
        const d1 = vector(head, head === a[0] ? a[1] : a.at(-2));
        const d2 = vector(tail, tail === b[0] ? b[1] : b.at(-2));
        const l1 = norm(d1), l2 = norm(d2);
        if (Math.min(l1, l2) < 8) continue;
        const cosine = (d1[0] * d2[0] + d1[1] * d2[1]) / (l1 * l2);
        if (cosine > 0.94) continuations.push({pair: [i, j], joint: label, gap: round(gap, 2), cosine: round(cosine, 3)});
      }
    }
  }
  const lengths = medians.map((m, index) => ({
    index, length: round(m.slice(1).reduce((sum, point, i) => sum + distance(m[i], point), 0), 1),
  }));
  return {
    char, tier: tiers.findIndex(tier => tier.has(char)) + 1, tsv_count: tsvCount,
    tsv_code: expected[columns.findIndex(k => k.startsWith('笔顺码'))],
    chai_count: features.length, chai_features: features.join(''),
    makemeahanzi_count: medians.length, delta, kind: delta < 0 ? 'merged' : delta > 0 ? 'split' : 'equal',
    collinear_continuations: continuations, shortest_medians: lengths.sort((a, b) => a.length - b.length).slice(0, 2),
    medians_point_counts: medians.map(m => m.length),
  };
});
const report = {
  total: rows.length, tsv_chai_agree: rows.filter(r => r.tsv_count === r.chai_count).length,
  makemeahanzi_merged: rows.filter(r => r.delta < 0).length, makemeahanzi_split: rows.filter(r => r.delta > 0).length,
  rows, note: '笔数以本地 TSV 和 hanzi-chai 展开交叉核对。上游 medians 的拆分或合并差异仍需以 GF 0023-2020 原件判定。',
};
fs.writeFileSync(new URL('report.json', import.meta.url), JSON.stringify(report, null, 1) + '\n');
console.log(JSON.stringify({...report, rows: undefined}));
if (!rows.length || report.tsv_chai_agree !== rows.length || rows.some(r => !r.delta)) process.exitCode = 1;
