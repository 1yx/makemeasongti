// 一级字部首分组脚本 scripts/candidate-inspection/tier1-radicals.mjs：从入库的 Unihan 18.0.0 kRSUnicode 切片重建分组。
//  ① 切片是 18.0.0 的原行子集：保留 Unicode 的版权与条款声明、版本行，条数等于目录里有 kRSUnicode 的字
//  ② 分组与 2026-12-06 手工生成的 data/tmp/tier1-radicals.json 同构：206 个部首号、3,500 字，n 降序；unified 是康熙部首字的 NFKC、block 是康熙部首字
//  ③ 撇号（部首的简化形式）按字记进 marks：纟 120' 73 字、糸 120 9 字；讠 149' 74、言 149 6
//  ④ 现成的 data/tmp/tier1-radicals.json 在时，--check 与它一致
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const SLICE = path.join(root, 'scripts/candidate-inspection/inputs/unihan-18.0.0-kRSUnicode.txt');
const SCRIPT = 'scripts/candidate-inspection/tier1-radicals.mjs';
const run = args => execFileSync(process.execPath, [SCRIPT, ...args], {cwd: root, encoding: 'utf8'});

test('① 切片：Unihan 18.0.0 原行子集，带版权与条款声明', () => {
  const text = fs.readFileSync(SLICE, 'utf8'), lines = text.split('\n');
  assert.ok(lines.includes('# Unicode Version 18.0.0'), '版本行');
  assert.ok(lines.some(l => l.startsWith('# © 2026 Unicode')), '版权行');
  assert.ok(lines.includes('# For terms of use and license, see https://www.unicode.org/terms_of_use.html'), '条款行');
  assert.ok(text.includes('# 来源：https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip'), '来源');
  const data = lines.filter(l => /^U\+[0-9A-F]+\tkRSUnicode\t/.test(l));
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8')).characters;
  assert.equal(data.length, Object.keys(catalog).length, '目录里每个字都有 kRSUnicode');
  const cps = data.map(l => parseInt(l.slice(2, l.indexOf('\t')), 16));
  assert.ok(cps.every((v, i) => !i || v > cps[i - 1]), '按码点升序');
  assert.ok(text.includes("\tkRSUnicode\t120'.3"), '红 的撇号原样保留');
});

test('②③ 分组：206 个部首号、3,500 字，与从前的分组同构，撇号进 marks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-tier1-radicals-'));
  try {
    const out = path.join(dir, 'tier1-radicals.json');
    const log = run(['--out', out]);
    assert.match(log, /一级 3500 字、206 个部首号/);
    const groups = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(groups.length, 206);
    assert.equal(groups.reduce((t, g) => t + g.n, 0), 3500);
    assert.ok(groups.every((g, i) => !i || (groups[i - 1].n > g.n || (groups[i - 1].n === g.n && groups[i - 1].r < g.r))), 'n 降序、并列按部首号升序');
    assert.deepEqual(Object.keys(groups[0]), ['r', 'unified', 'block', 'n', 'chars', 'marks']);
    const by = r => groups.find(g => g.r === r);
    assert.deepEqual([by(120).n, by(120).unified, by(120).block], [82, '糸', '⽷'], 'unified 是康熙部首字的 NFKC，block 是康熙部首字');
    const marks = Object.fromEntries(Object.entries(by(120).marks).map(([k, v]) => [k, [...v]]));
    assert.deepEqual([marks["'"].length, marks[''].length], [73, 9], '纟 120\' 73 字、糸 120 9 字');
    assert.ok(marks[''].join('') === '系素索紧紊累紫絮繁', '底下的糸不带撇号');
    assert.ok(marks["'"].includes('红') && marks["'"].includes('绅'));
    assert.deepEqual([by(149).marks["'"].length, by(149).marks[''].length], [74, 6], '讠 149\'、言 149');
    assert.deepEqual([by(167).marks["'"].length, by(167).marks[''].length], [58, 2], '钅 167\'、金 167');
    assert.deepEqual([by(64).n, by(85).n, by(30).n], [200, 190, 175], '手部 200（扌 187＋手 13）、水部 190（氵 183＋水 7）、口部 175（与从前一致）');
    // 现成的 data/tmp/tier1-radicals.json（若有）在去掉 marks 之后与重建结果逐字相同
    const existing = path.join(root, 'data/tmp/tier1-radicals.json');
    if (fs.existsSync(existing)) {
      const strip = list => JSON.stringify(list.map(({marks, ...g}) => g));
      assert.equal(strip(JSON.parse(fs.readFileSync(existing, 'utf8'))), strip(groups));
    }
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('④ --check：对现成的 data/tmp/tier1-radicals.json 核对', t => {
  if (!fs.existsSync(path.join(root, 'data/tmp/tier1-radicals.json'))) { t.diagnostic('data/tmp/tier1-radicals.json 不在，跳过'); return; }
  const r = spawnSync(process.execPath, [SCRIPT, '--check'], {cwd: root, encoding: 'utf8'});
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /一致：206 个部首号、3500 字/);
});
