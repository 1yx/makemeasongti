// 修桥状态：bridgeInput / bridgeState / bridgeRead / bridgeWrite（含操作日志）。
import fs from 'node:fs';
import path from 'node:path';

export function createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces}) {
  const {root, dir, catalog, files} = ctx;
  const endpoints = new Map();

  function bridgeInput(char) {
    const code = char.codePointAt(0).toString(16);
    const file = path.join(root, 'data/font-inputs', code + '.json');
    if (!fs.existsSync(file)) return null;
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!catalog.characters[char] || cached.char !== char) return null;
    const input = {...cached, id: 'production-' + code, expected_count: catalog.characters[char].count};
    if (!endpoints.has(input.id)) endpoints.set(input.id, endpointsFor(input));
    return input;
  }
  function bridgeState(input, saved) {
    const bridges = saved?.bridges || endpoints.get(input.id).bridges;
    validateBridges(bridges, endpoints.get(input.id).endpoints);
    const cap_precision = saved?.cap_precision || 'native';
    if (!['native', 'legacy_integer'].includes(cap_precision)) throw Error('笔端精度设置无效');
    const cut_style = saved?.cut_style || 'straight';
    if (!['straight', 'rounded'].includes(cut_style)) throw Error('切口样式无效');
    const auto_recovery = saved?.auto_recovery ?? true;
    if (typeof auto_recovery !== 'boolean') throw Error('自动切分设置无效');
    const key = b => b.map(p => p.join(',')).sort().join('|');
    const preserved = cut_style === 'straight' ? bridges : (saved?.preserve_bridges || []);
    validateBridges(preserved, endpoints.get(input.id).endpoints);
    const active = new Set(bridges.map(key));
    const preserve_bridges = preserved.filter(b => active.has(key(b)));
    const result = extract({...input, cap_precision, cut_style, preserve_bridges}, bridges);
    const n = result.raw.length;
    const entry_ = catalog.characters[input.char];
    const defaults = entry_ && n === entry_.count && (!saved?.order || !saved.reversed)
      ? generate(input, entry_, catalog.models, {hash: input.hash, bridges, preserve_bridges, cap_precision, cut_style, auto_recovery: false}) : null;
    const order = saved?.order ?? defaults?.order ?? Array.from({length: n}, (_, i) => i);
    const reversed = saved?.reversed ?? defaults?.reversed ?? Array(n).fill(false);
    if (order.length !== n || new Set(order).size !== n || order.some(i => !Number.isInteger(i) || i < 0 || i >= n) || reversed.length !== n || reversed.some(x => typeof x !== 'boolean')) throw Error('笔顺或方向数据无效');
    return {...input, ...result, bridges, preserve_bridges, auto_recovery, order, reversed, reference: saved?.reference || null,
      endpoints: endpoints.get(input.id).endpoints.map(e => ({point: e.point, corner: e.corner})), review: 'pending', automatic_bridges: endpoints.get(input.id).bridges};
  }
  const bridgeDraft = input => path.join(dir, 'bridges', `wenjin-${input.char.codePointAt(0).toString(16)}.json`);
  function bridgeRead(input) {
    const p = bridgeDraft(input);
    const record = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
    if (record && record.hash !== input.hash) throw Error('字形来源已变化，请先备份旧草稿');
    const candidateFile = files(input.char, 'auto');
    const candidate = fs.existsSync(candidateFile) ? JSON.parse(fs.readFileSync(candidateFile, 'utf8')) : null;
    if (candidate?.hash === input.hash && candidate.status !== 'failed' && (!record || candidate.method === 'median_guided_bridge' && 'recovery_from_draft' in candidate && candidate.recovery_from_draft === (record.updated_at || null))) return candidate;
    return record;
  }
  function bridgeWrite(input, s) {
    fs.mkdirSync(path.dirname(bridgeDraft(input)), {recursive: true});
    const p = bridgeDraft(input), temp = p + '.tmp';
    fs.writeFileSync(temp, JSON.stringify({id: input.id, char: input.char, font: input.font, hash: input.hash, bridges: s.bridges, preserve_bridges: s.preserve_bridges, cap_precision: s.cap_precision, cut_style: s.cut_style, auto_recovery: s.auto_recovery, order: s.order, reversed: s.reversed, reference: s.reference, updated_at: new Date().toISOString()}, null, 2));
    fs.renameSync(temp, p);
  }
  function logEdit(input, body, prevBridges) {
    const key = b => b.map(p => p.join(',')).sort().join('|');
    const fmt = b => b.map(p => p.map(x => +Number(x).toFixed(2)));
    const prevKeys = new Set((prevBridges.bridges || []).map(key));
    const nextKeys = new Set(body.bridges.map(key));
    const entry = {
      ts: new Date().toISOString(),
      char: input.char,
      action: body.action || 'edit',
      added: fmt(body.bridges.filter(b => !prevKeys.has(key(b)))),
      removed: fmt((prevBridges.bridges || []).filter(b => !nextKeys.has(key(b)))),
      order_changed: body.order !== undefined,
      reversed_changed: body.reversed !== undefined,
      selected: body.selected || null,
      bridge_count: body.bridges.length,
    };
    fs.appendFileSync(
      path.join(dir, 'bridges', `wenjin-${input.char.codePointAt(0).toString(16)}-log.jsonl`),
      JSON.stringify(entry) + '\n');
  }
  return {endpoints, bridgeInput, bridgeState, bridgeRead, bridgeWrite, logEdit};
}
