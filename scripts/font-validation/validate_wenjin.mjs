import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {loadFonts} from '../../app/lib/font-extract.mjs';
import {root, gscTiers, medianChars} from '../validation-inputs.mjs';

const {values} = parseArgs({options: {render: {type: 'boolean'}}});
const directory = new URL('vendor/wenjin/ttf/', root);
const names = ['P0', 'P2', 'P3'].map(part => `WenJinMincho${part}-Regular.ttf`);
const fonts = loadFonts(fileURLToPath(directory)).filter(font => names.includes(font.name));
if (fonts.length !== names.length) throw Error('Missing WenJin font segments');
function metadata(buf) {
  const tables = {};
  for (let i = 0; i < buf.readUInt16BE(4); i++) {
    const at = 12 + i * 16;
    tables[buf.toString('ascii', at, at + 4)] = buf.readUInt32BE(at + 8);
  }
  const start = tables.name, storage = start + buf.readUInt16BE(start + 4);
  const result = {units_per_em: buf.readUInt16BE(tables.head + 18), version: [], license_url: []};
  for (let i = 0; i < buf.readUInt16BE(start + 2); i++) {
    const at = start + 6 + i * 12, platform = buf.readUInt16BE(at);
    const id = buf.readUInt16BE(at + 6), key = {5: 'version', 14: 'license_url'}[id];
    if (!key) continue;
    const length = buf.readUInt16BE(at + 8), offset = storage + buf.readUInt16BE(at + 10);
    const raw = buf.subarray(offset, offset + length);
    const text = platform === 0 || platform === 3
      ? Buffer.from(raw).swap16().toString('utf16le') : new TextDecoder('macintosh').decode(raw);
    result[key].push(text);
  }
  for (const key of ['version', 'license_url']) result[key] = [...new Set(result[key])].sort();
  return result;
}
const chars = gscTiers().flat(), existing = medianChars();
if (chars.length !== 8105 || new Set(chars).size !== 8105) throw Error('Expected 8105 unique GSC characters');
const covered = char => fonts.some(font => font.cmap.has(char.codePointAt(0)));
const missing = chars.filter(char => !existing.has(char));
const uncovered = chars.filter(char => !covered(char)).sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
console.log(JSON.stringify({
  faces: Object.fromEntries(fonts.map(font => [font.name, {...metadata(font.buf), cmap_count: font.cmap.size,
    gsc_coverage: chars.filter(char => font.cmap.has(char.codePointAt(0))).length}])),
  gsc_count: chars.length, covered_count: chars.length - uncovered.length,
  missing_medians_count: missing.length, missing_medians_covered: missing.filter(covered).length,
  non_bmp_count: chars.filter(char => char.codePointAt(0) > 0xffff).length, uncovered,
  visual_review: 'not_performed', license_scope: 'not_determined',
}, null, 2));
if (uncovered.length) process.exitCode = 1;

if (values.render) {
  const sources = [['文津', fileURLToPath(new URL(names[0], directory))],
    ['UKai-G', '/tmp/ukai/usr/share/fonts/truetype/arphic/ukai.ttc'], ['Hana-J', '/tmp/hanamin/HanaMinA.ttf']];
  const unavailable = sources.filter(([, file]) => !fs.existsSync(file));
  if (unavailable.length) {
    console.error('缺少参考字体，未生成对比图：' + unavailable.map(([, file]) => file).join(', '));
  } else {
    const {launchBrowser} = await import('../validation-browser.mjs');
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.setViewportSize({width: 2040, height: 490});
      const rows = sources.map(([label, file], i) => ({
        label, family: 'Sample' + i, base64: fs.readFileSync(file).toString('base64'),
      }));
      await page.setContent('<canvas width="2040" height="490"></canvas><style>body{margin:0}</style>');
      await page.evaluate(async rows => {
        const ctx = document.querySelector('canvas').getContext('2d');
        ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 2040, 490);
        for (const [i, {label, family, base64}] of rows.entries()) {
          const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
          const face = await new FontFace(family, bytes).load();
          document.fonts.add(face);
          ctx.fillStyle = 'blue'; ctx.font = '18px sans-serif'; ctx.fillText(label, 6, 88 + i * 150);
          ctx.fillStyle = 'black'; ctx.font = `110px ${family}`;
          [...'直骨令者真具温黑写角着边红'].forEach((char, j) => ctx.fillText(char, 100 + j * 145, 120 + i * 150));
        }
      }, rows);
      await page.locator('canvas').screenshot({path: fileURLToPath(new URL('jg-compare.png', import.meta.url))});
    } finally { await browser.close(); }
  }
}
