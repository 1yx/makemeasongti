// 渲染任意桥集的区域切分（不含笔序）：原生桥，或给定桥集（JSON 数组）。
//   node scripts/candidate-inspection/render-raw.mjs 字 native out.png
//   node scripts/candidate-inspection/render-raw.mjs 字 '[[[x,y],[x,y]],…]' out.png
import {chromium} from 'playwright';
import {tool} from '../upstream-vector-validation/tool.mjs';
import {extract, endpointsFor, mediansFor} from '../../app/lib/bridge-core.mjs';
import {read, fontFile, parseArgs, colors} from './lib.mjs';

const argv = process.argv.slice(2);
const [char, bridgeSpec, out] = argv;
if (!char || !bridgeSpec || !out) throw Error('用法：node scripts/candidate-inspection/render-raw.mjs 字 native|桥集JSON out.png');
const input = {...read(fontFile(char)), cut_style: 'straight'};
const bridges = bridgeSpec === 'native' ? endpointsFor(input).bridges : JSON.parse(bridgeSpec);
const result = extract(input, bridges);
const medians = mediansFor(result.raw);
const g = [`<g transform="translate(0 900) scale(1 -1)">`];
for (const poly of tool.svg.convertSVGPathToPaths(input.path).map(x => tool.svg.getPolygonApproximation(x, 2))) g.push(`<polygon points="${poly.map(p => p.join(',')).join(' ')}" fill="#eee" stroke="#aaa"/>`);
result.raw.forEach((p, i) => {
  const color = colors[i % colors.length];
  for (const ring of tool.svg.convertSVGPathToPaths(p)) g.push(`<polygon points="${tool.svg.getPolygonApproximation(ring, 2).map(q => q.join(',')).join(' ')}" fill="${color}" fill-opacity="0.5" stroke="${color}" stroke-width="3"/>`);
  if (medians[i]) {
    g.push(`<polyline points="${medians[i].map(q => q.join(',')).join(' ')}" fill="none" stroke="#000" stroke-width="3"/><circle cx="${medians[i][0][0]}" cy="${medians[i][0][1]}" r="7" fill="#0c0"/><circle cx="${medians[i].at(-1)[0]}" cy="${medians[i].at(-1)[1]}" r="7" fill="#c00"/>`);
    const m = medians[i][1] ?? [500, 500];
    g.push(`<text x="${m[0] + 12}" y="${m[1]}" font-size="44" font-weight="bold" transform="scale(1 -1)">r${i}</text>`);
  }
});
bridges.forEach((b, i) => { g.push(`<line x1="${b[0][0]}" y1="${b[0][1]}" x2="${b[1][0]}" y2="${b[1][1]}" stroke="#f00" stroke-width="5"/><text x="${b[0][0] + 6}" y="${b[0][1]}" font-size="20" fill="#f00" transform="scale(1 -1)">B${i + 1}</text>`); });
g.push('</g>');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport: {width: 1024, height: 1024}});
  await page.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">${g.join('')}</svg></body>`);
  await page.locator('svg').screenshot({path: out});
} finally { await browser.close(); }
console.log(`区域 ${result.raw.length}；log ${JSON.stringify(result.log)}；中线 ${medians.map((m, i) => m ? `r${i}:${m[0].map(Math.round)}→${m.at(-1).map(Math.round)}` : `r${i}:无`).join(' ')}`);
