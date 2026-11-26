// 把候选渲染成 PNG：原始轮廓浅灰、各笔区域按笔号着色、切分桥红色并标端点、中线带起止点与笔号。
//   node scripts/candidate-inspection/render.mjs 沥 伪 [字…] [--cand 候选.json] [--out 目录]
// 默认读 data/auto 中的落盘候选；--cand 可指定任意候选 JSON（如 generate-memory.mjs 的输出）。
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
import {root, read, autoFile, fontFile, parseArgs, candidateSvg, svgToPng, summaryLine, API} from './lib.mjs';

const {chars, options} = parseArgs(process.argv.slice(2), {valueOptions: ['--cand', '--out']});
if (!chars.length) throw Error('用法：node scripts/candidate-inspection/render.mjs 字 [字…] [--cand 候选.json] [--out 目录]');
const outDir = path.resolve(options.out ?? '/tmp/candidate-inspection');
fs.mkdirSync(outDir, {recursive: true});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport: {width: 1024, height: 1024}});
  for (const char of chars) {
    const candidate = options.cand ? JSON.parse(fs.readFileSync(path.resolve(options.cand), 'utf8')) : read(autoFile(char));
    if (!candidate) { console.log(char, '没有候选'); continue; }
    const input = read(fontFile(char));
    const data = await fetch(`${API}/api/character?char=${encodeURIComponent(char)}`).then(r => r.json());
    const file = path.join(outDir, `${char}${options.cand ? '-' + path.basename(options.cand, '.json') : ''}.png`);
    await svgToPng(page, candidateSvg(candidate, input), file);
    console.log(file);
    console.log(summaryLine(char, candidate, data));
    candidate.glyph.medians.forEach((m, k) => console.log(`  笔${k + 1} ${candidate.sequence[k][0]} 有向中线 ${m ? m[0].map(Math.round) + '→' + m.at(-1).map(Math.round) : '无'}`));
  }
} finally { await browser.close(); }
