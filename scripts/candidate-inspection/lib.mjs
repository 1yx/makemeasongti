// 候选检查工具的共用部分：数据上下文、轮廓几何、候选渲染与命令行解析。全部只读 data/（除非工具本身经 API 写入）。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {candidateDirFor} from '../../app/lib/candidate-dir.mjs';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const ctx = createContext(root, path.join(root, 'data'));
export const candidates = createCandidates(ctx, {canApprove});
export const catalog = ctx.catalog;
export const read = file => fs.existsSync(path.resolve(root, file)) ? JSON.parse(fs.readFileSync(path.resolve(root, file), 'utf8')) : null;
export const codeOf = char => char.codePointAt(0).toString(16);
// 候选目录：链接式工作区里指向主工作区的那一份（app/lib/candidate-dir.mjs），所以是绝对路径；read 对绝对路径原样解析
export const candidateDir = candidateDirFor(root, path.join(root, 'data'));
export const autoFile = char => path.join(candidateDir, `${codeOf(char)}.json`);
export const fontFile = char => `data/font-inputs/${codeOf(char)}.json`;
export const API = 'http://127.0.0.1:4410';
export const colors = ['#c0322b', '#2980b9', '#16804a', '#884ea0', '#b66500', '#006b70', '#bd3e79', '#e67e22', '#2c3e50', '#7f8c8d', '#16a085', '#8e44ad', '#d35400', '#27ae60', '#b33771', '#1abc9c', '#e74c3c', '#34495e', '#9b59b6', '#f39c12'];

// 解析命令行：位置参数为字，--name value 取值，--flag 布尔。
export function parseArgs(argv, {valueOptions = [], flagOptions = []} = {}) {
  const chars = [], options = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) { options[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      if (valueOptions.includes(a)) options[a.slice(2)] = argv[++i];
      else if (flagOptions.includes(a)) options[a.slice(2)] = true;
      else throw Error('未知参数 ' + a);
    } else for (const ch of a) {
      if (!/\p{Script=Han}/u.test(ch)) throw Error('未知字符 ' + ch);
      if (!catalog.characters[ch]) throw Error('目录中没有 ' + ch);
      chars.push(ch);
    }
  }
  return {chars, options};
}
// 审图页用的宽调色板：24 色两两可区分，供 17 笔以上的字（麟 23 笔、鳞 20 笔）不撞色；render.mjs 默认仍用 colors。
export const wideColors = ['#c0322b', '#2980b9', '#16804a', '#884ea0', '#b66500', '#006b70', '#bd3e79', '#e67e22', '#2c3e50', '#7f8c8d', '#16a085', '#8e44ad', '#d35400', '#27ae60', '#b33771', '#1abc9c',
  '#0d3b66', '#8ac926', '#ff595e', '#6a4c93', '#1982c4', '#ffca3a', '#2ec4b6', '#a44a3f'];
// 字表参数：位置参数可以是汉字串，也可以是 @文件（连写一行或一行一字都收）。去空白、去重、保序；
// 目录外或非汉字的字符不中止，放进 missing 让调用方报告。文件路径先按当前目录解析，再按仓库根。
export function charlist(tokens, {characters = catalog.characters} = {}) {
  const chars = [], missing = [];
  const push = text => {
    for (const ch of text) {
      if (/\s/u.test(ch)) continue;
      if (!/\p{Script=Han}/u.test(ch) || !characters[ch]) { if (!missing.includes(ch)) missing.push(ch); continue; }
      if (!chars.includes(ch)) chars.push(ch);
    }
  };
  for (const token of tokens) {
    if (!token.startsWith('@')) { push(token); continue; }
    const file = [path.resolve(token.slice(1)), path.resolve(root, token.slice(1))].find(f => fs.existsSync(f));
    if (!file) throw Error('字表文件不存在 ' + token.slice(1));
    push(fs.readFileSync(file, 'utf8'));
  }
  return {chars, missing};
}
// 字表文件：按空白分词。
export const readChars = file => [...new Set(fs.readFileSync(path.resolve(root, file), 'utf8').split(/\s+/).filter(Boolean).join(''))];

// 经生产 API 调用（带与 Host 一致的 Origin，否则服务端判为无效来源）。
// 批量重建时两次调用之间常隔好几秒（本地栅格测量），服务端按 keep-alive 超时关掉空闲连接的那一刻发下一次请求会 ECONNRESET：
// 连接层失败（fetch 或读响应体自己抛 TypeError）等 1 秒重发，最多三次；HTTP 错误状态不重发。
export async function api(route, body) {
  for (let attempt = 0; ; attempt++) {
    let response, data;
    try {
      response = await fetch(API + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: API}, body: JSON.stringify(body)} : undefined);
      data = await response.json();
    } catch (error) {
      if (attempt >= 2 || !(error instanceof TypeError)) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000));
      continue;
    }
    if (!response.ok) throw Error(route + ' ' + response.status + ' ' + JSON.stringify(data));
    return data;
  }
}

export const polygons = pathString => tool.svg.convertSVGPathToPaths(pathString).map(ring => tool.svg.getPolygonApproximation(ring, 4));
export const within = (polys, point) => polys.filter(poly => tool.svg.polygonContainsPoint(poly, point)).length % 2 === 1;
export const bounds = points => {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
export const regionOwners = (candidate, point) => candidate.order.map((region, k) => within(polygons(candidate.raw[region]), point) ? `${k + 1}${candidate.sequence[k][0]}` : null).filter(Boolean);

// 候选 → SVG：原始轮廓浅灰、各笔区域按笔号着色、切分桥红色、中线带起止点与笔号。
export function candidateSvg(candidate, input, {size = 1024, numbers = true, palette = colors, regionNumbers = false} = {}) {
  const g = [`<g transform="translate(0 900) scale(1 -1)">`], labels = [];
  for (const poly of tool.svg.convertSVGPathToPaths(input.path).map(ring => tool.svg.getPolygonApproximation(ring, 2)))
    g.push(`<polygon points="${poly.map(p => p.join(',')).join(' ')}" fill="#ddd" stroke="#999" stroke-width="1"/>`);
  candidate.order.forEach((region, i) => {
    const color = palette[i % palette.length];
    for (const ring of tool.svg.convertSVGPathToPaths(candidate.raw[region])) {
      const poly = tool.svg.getPolygonApproximation(ring, 2);
      g.push(`<polygon points="${poly.map(p => p.join(',')).join(' ')}" fill="${color}" fill-opacity="0.45" stroke="${color}" stroke-width="2"/>`);
    }
    if (regionNumbers) {
      // 区域编号落在中线中点附近（没有中线时取轮廓顶点均值），白底黑字保证在任何底色上可读。
      const m = candidate.glyph.medians[i];
      const pts = m && m.length ? m : tool.svg.convertSVGPathToPaths(candidate.raw[region]).flatMap(s => [s.start, s.end]);
      const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
      labels.push({c, text: `r${i + 1}`});
    }
  });
  candidate.bridges.forEach((b, i) => {
    g.push(`<line x1="${b[0][0]}" y1="${b[0][1]}" x2="${b[1][0]}" y2="${b[1][1]}" stroke="#f00" stroke-width="4"/>`);
    for (const p of b) g.push(`<circle cx="${p[0]}" cy="${p[1]}" r="6" fill="#f00"/>`);
    if (numbers) g.push(`<text x="${(b[0][0] + b[1][0]) / 2 + 8}" y="${(b[0][1] + b[1][1]) / 2}" font-size="22" fill="#f00" transform="scale(1 -1)">B${i + 1}</text>`);
  });
  candidate.glyph.medians.forEach((m, i) => {
    if (!m) return;
    g.push(`<polyline points="${m.map(p => p.join(',')).join(' ')}" fill="none" stroke="#000" stroke-width="3"/>`);
    g.push(`<circle cx="${m[0][0]}" cy="${m[0][1]}" r="7" fill="#0c0"/><circle cx="${m.at(-1)[0]}" cy="${m.at(-1)[1]}" r="7" fill="#c00"/>`);
    if (numbers) {
      const mid = m[Math.floor(m.length / 2)];
      g.push(`<text x="${mid[0] + 10}" y="${mid[1]}" font-size="34" font-weight="bold" fill="#000" transform="scale(1 -1)">${i + 1}</text>`);
    }
  });
  g.push('</g>');
  // 区域编号画在翻转组之外（图像坐标），白圆底黑字，不受 scale(1 -1) 的基线翻转影响。
  for (const {c, text} of labels) g.push(`<circle cx="${c[0]}" cy="${900 - c[1]}" r="17" fill="#fff" stroke="#000" stroke-width="1.5"/><text x="${c[0]}" y="${900 - c[1]}" font-size="18" font-weight="bold" fill="#000" text-anchor="middle" dominant-baseline="central">${text}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="white"/>${g.join('')}</svg>`;
}
// 用 Playwright 把 SVG 存成 PNG。
export async function svgToPng(page, svg, file) {
  await page.setContent(`<body style="margin:0">${svg}</body>`);
  await page.locator('svg').first().screenshot({path: file});
}
export const feature = (char, k) => catalog.characters[char].sequence[k][0];
// 自动判定摘要一行。
export function summaryLine(char, candidate, data) {
  const ar = candidate.automatic_review || {};
  return `${char} rev ${candidate.revision.slice(0, 12)} ${candidate.method} ${data?.status ?? candidate.status} acc=${!!data?.accepted} 几何 ${candidate.geometry ? candidate.geometry.missing_px + '/' + candidate.geometry.overflow_px : '-'} 越界 ${candidate.geometry?.strokes.filter(s => s.median_points_outside).map(s => s.stroke).join(',') || '-'} 可疑 ${ar.suspect_strokes?.join(',') || '-'} 检查 ${(ar.stroke_checks || []).map(x => x.stroke + ':' + x.rule).join(',') || '-'} 未覆盖 ${ar.uncovered}/${ar.limit} 阻断 ${ar.blocking?.join(',') || '-'}`;
}
