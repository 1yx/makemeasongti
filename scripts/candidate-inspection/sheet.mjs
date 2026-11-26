// 多字缩略图表（每张 8 字，4 列）：着色同 render.mjs，标题带自动判定摘要。用于快速浏览一组字。
//   node scripts/candidate-inspection/sheet.mjs 字串 [--cand 候选.json] [--out 目录]
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
import {read, autoFile, fontFile, parseArgs, candidateSvg, summaryLine, API} from './lib.mjs';

const {chars, options} = parseArgs(process.argv.slice(2), {valueOptions: ['--cand', '--out']});
if (!chars.length) throw Error('用法：node scripts/candidate-inspection/sheet.mjs 字串 [--out 目录]');
const outDir = path.resolve(options.out ?? '/tmp/candidate-inspection');
fs.mkdirSync(outDir, {recursive: true});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport: {width: 2000, height: 600}});
  const tiles = [];
  for (const char of chars) {
    const candidate = options.cand ? JSON.parse(fs.readFileSync(path.resolve(options.cand), 'utf8')) : read(autoFile(char));
    if (!candidate) { console.log(char, '没有候选'); continue; }
    const data = await fetch(`${API}/api/character?char=${encodeURIComponent(char)}`).then(r => r.json());
    const info = summaryLine(char, candidate, data);
    console.log(info);
    const svg = candidateSvg(candidate, read(fontFile(char)), {size: 500, numbers: true});
    tiles.push(`<div style="width:500px"><div style="font:12px sans-serif;height:28px;overflow:hidden">${info}</div><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"/></div>`);
  }
  for (const [k, chunk] of [tiles.slice(0, 8), tiles.slice(8, 16), tiles.slice(16, 24), tiles.slice(24)].entries()) {
    if (!chunk.length) continue;
    await page.setContent(`<body style="margin:0;display:grid;grid-template-columns:repeat(4,500px)">${chunk.join('')}</body>`);
    await page.screenshot({path: path.join(outDir, `sheet${k + 1}.png`), fullPage: true});
    console.log(path.join(outDir, `sheet${k + 1}.png`));
  }
} finally { await browser.close(); }
