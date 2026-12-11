import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {loadFonts, extractGlyph} from '../../app/lib/font-extract.mjs';
import {root, bytes, json, sha} from '../validation-inputs.mjs';
const chars = [...'㧙䀣䎵䏟䖩䛑䟤䩛䪐佖咇妼怭柲珌祕袐鉍飶馝駜鮅𢁽𤇩𥑖𥹅𦣥𨠔𨸼𩨲𪏺'];
assert.equal(new Set(chars).size, 31);
const fonts = loadFonts(fileURLToPath(new URL('vendor/wenjin/ttf/', root)));
const targets = chars.map(char => {
  if (!fonts.some(font => font.cmap.has(char.codePointAt(0)))) return {char, status: 'missing_font'};
  const glyph = extractGlyph(fonts, char);
  return {char, font: glyph.font_file, font_sha256: glyph.font_sha256, contours: glyph.contours};
});
const templateFile = 'data/reviewed/珌.json', template = json(templateFile);
// 模板五笔的笔名随模板走：目标各笔的中线按同一套轮廓量规则现量时要按笔名定走势（点、竖弯钩、点、撇、点）
const features = json('data/catalog.json').characters['珌'].sequence.slice(4).map(s => s[0]);
assert.equal(features.length, 5);
const source = {char: '珌', template_sha256: sha(bytes(templateFile)), native_contour_indices: [0, 1, 2, 4],
  strokes: template.strokes.slice(4), medians: template.medians.slice(4), features, bridges: json('data/bridges/wenjin-73cc.json').bridges};
fs.writeFileSync(new URL('inputs.json', import.meta.url), JSON.stringify({size: 1024, source, targets}, null, 2));
console.log(`Prepared ${targets.length} targets, ${targets.filter(t => t.contours).length} covered`);
