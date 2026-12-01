// 生成接点样本冻结测试用的固定人工输入快照：只收 freeze-samples.mjs 会查阅、且结果会影响四份清单的人工记录。
//   node scripts/stroke-junction-validation/snapshot-input.mjs            # 从仓库实时人工库刷新 app/test/fixtures/stroke-junction-freeze/
// 选字规则与 freeze-samples.mjs 一致：肩部人工核实字、十字回归字、留出十字候选（B 批）、横撇回归字与全部横撇候选；
// 其中只保留「人工确认且哈希吻合、且有落盘候选」的字——未确认的字在读入时就返回空，不需要进快照。
// 落盘候选只保留 discoverJunctions 用到的字段（raw、order、glyph.medians、sequence），人工产物整份保留（确认判断要对它算哈希）。
// 这是维护命令：人工库变化后由人决定是否刷新快照；测试本身只读快照。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {validationContext, humanRecord, read, HELDOUT_CROSSING_CANDIDATES} from './lib.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const target = path.join(root, 'app/test/fixtures/stroke-junction-freeze');
const ctx = validationContext();
const shoulderSamples = read('scripts/production/ren-shoulder-samples-20261125.json');
const B = HELDOUT_CROSSING_CANDIDATES;
const hengpieCandidates = Object.entries(ctx.catalog.characters).filter(([ch, e]) => e.tier && ctx.catalog.models[ch]?.glyph?.operator === '⿰' && e.sequence[0][0] === '横撇' && e.sequence[1][0] === '竖钩').map(([ch]) => ch);
const consulted = [...new Set([...shoulderSamples.human_verified.map(s => s.char), '半', '耕', '什', ...B, '孙', '孩', '孺', ...hengpieCandidates])];
const code = char => char.codePointAt(0).toString(16);

const chars = [];
for (const dir of ['reviews', 'auto', 'reviewed']) fs.rmSync(path.join(target, dir), {recursive: true, force: true});
for (const char of consulted) {
  const human = humanRecord(ctx, char);
  if (!human.confirmed || !human.stored) continue;
  const stored = human.stored;
  const minimal = {char, revision: stored.revision, raw: stored.raw, order: stored.order, glyph: {medians: stored.glyph.medians}, sequence: stored.sequence};
  for (const [dir, file, value] of [['reviews', `${code(char)}.json`, human.review], ['auto', `${code(char)}.json`, minimal], ['reviewed', `${char}.json`, human.product]]) {
    fs.mkdirSync(path.join(target, dir), {recursive: true});
    fs.writeFileSync(path.join(target, dir, file), JSON.stringify(value));
  }
  chars.push(char);
}
const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim();
fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify({schema: 1, generatedFrom: 'data/ (reviews, auto, reviewed) at git ' + head, rule: 'freeze-samples.mjs 查阅 ∧ 人工确认 ∧ 哈希吻合 ∧ 有落盘候选；auto 只留 raw/order/glyph.medians/sequence', chars, count: chars.length}, null, 1) + '\n');
console.log(`快照 ${chars.length} 字 → ${path.relative(root, target)}：${chars.join('')}`);
