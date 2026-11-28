// 字表参数解析：位置参数收汉字串或 @文件（连写一行／一行一字），去空白去重保序；目录外字符报告不中止。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {charlist, catalog} from '../../scripts/candidate-inspection/lib.mjs';

test('字串输入：那鳞', () => {
  const {chars, missing} = charlist(['那鳞']);
  assert.deepEqual(chars, ['那', '鳞']);
  assert.deepEqual(missing, []);
});

test('文件输入：连写一行与一行一字得到同一字集且保序', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'charlist-'));
  try {
    const joined = path.join(dir, 'joined.txt'), lines = path.join(dir, 'lines.txt');
    fs.writeFileSync(joined, '残馒锡乳\n');
    fs.writeFileSync(lines, '残\n馒\n锡\n乳\n');
    const a = charlist(['@' + joined]), b = charlist(['@' + lines]);
    assert.deepEqual(a.chars, ['残', '馒', '锡', '乳']);
    assert.deepEqual(b.chars, a.chars);
    assert.deepEqual(a.missing, []);
    assert.deepEqual(b.missing, []);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('去重与混排：字串与文件混用、重复字只保留一次', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'charlist-'));
  try {
    const file = path.join(dir, 'more.txt');
    fs.writeFileSync(file, ' 鳞那\n锅\n');
    const {chars} = charlist(['那鳞', '@' + file, '锅']);
    assert.deepEqual(chars, ['那', '鳞', '锅']);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('含目录外或非汉字符：报出该字符并继续处理其余字', () => {
  const outsider = [...'員囍'].find(ch => !catalog.characters[ch]);
  assert.ok(outsider, '测试前提：需要一个目录外的汉字');
  const {chars, missing} = charlist(['那' + outsider + '鳞', 'x']);
  assert.deepEqual(chars, ['那', '鳞']);
  assert.deepEqual(missing, [outsider, 'x']);
});

test('文件不存在时抛错并指出路径', () => {
  assert.throws(() => charlist(['@/nonexistent/charlist-' + Date.now() + '.txt']), /字表文件不存在/);
});
