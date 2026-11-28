// 审图页调色板：candidateSvg 可选宽调色板与区域编号；默认输出不变（render.mjs 的颜色与标注习惯不受影响）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {candidateSvg, colors, wideColors, read, autoFile, fontFile} from '../../scripts/candidate-inspection/lib.mjs';

const char = '麟';
const candidate = read(autoFile(char)), input = read(fontFile(char));
const regionColors = svg => [...svg.matchAll(/<polygon points="[^"]*" fill="(#[0-9a-f]{6})" fill-opacity="0.45"/g)].map(m => m[1]);

test('前提：麟 23 笔，默认 16 色调色板下会撞色', () => {
  assert.equal(candidate.glyph.strokes.length, 23);
  const used = regionColors(candidateSvg(candidate, input));
  assert.equal(used.length, 23);
  assert.ok(new Set(used).size < 23, '默认调色板 16 色循环，23 笔必有重复');
});

test('宽调色板下 23 笔颜色两两不同', () => {
  const used = regionColors(candidateSvg(candidate, input, {palette: wideColors}));
  assert.equal(used.length, 23);
  assert.equal(new Set(used).size, 23);
  assert.ok(wideColors.length >= 24);
});

test('区域编号只在开启时出现，且每区一个', () => {
  const plain = candidateSvg(candidate, input);
  const labelled = candidateSvg(candidate, input, {palette: wideColors, regionNumbers: true});
  assert.equal((plain.match(/text-anchor="middle"/g) || []).length, 0);
  assert.equal((labelled.match(/text-anchor="middle"/g) || []).length, 23);
  for (let i = 1; i <= 23; i++) assert.ok(labelled.includes(`>r${i}</text>`), '缺 r' + i);
});

test('默认调用与显式默认参数的输出逐字相同', () => {
  assert.equal(candidateSvg(candidate, input), candidateSvg(candidate, input, {size: 1024, numbers: true, palette: colors, regionNumbers: false}));
});
