// 走势签名（OpenSpec stroke-name-trends）：把按轮廓量出的新中线写成可读的走势类。签名只用最终中线的点与剖面的腿——直线腿一个角度（10° 档）、
// 曲线腿起收两个角度（起 10° 档、收 20° 档，差不到 15° 只记一个）、钩只记「钩」、短腿只记直／曲；起笔头（第一条短曲腿）不算一腿；
// 钩从末端认，剖面没标钩的（竖与钩并在一条曲线腿里的横折钩）也切出「钩」；算不出中线的给原因。先用合成中线核对每条规则，再用真实的笔核对：
// 木 的撇捺与自由起笔的同类，大 的捺带着一段横、起笔走向是 0 度。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {binAngle, angleGap, windowDirection, legCuts, hookTailStart, trendSignature, trendFor, TREND, legsOfLine, taperKind} from '../lib/stroke-trends.mjs';
import {outlineMedianForStroke} from '../lib/bridges/outline-median.mjs';
import {productFile} from './helpers/products.mjs';

// 这个模块不进 app/lib/bridges/：context.mjs 的 algorithmHash 把那个目录下每个 .mjs 都算进去，签名不参与生成，
// 放进去会让未验收的候选无谓地过期（第一次提交就踩了：machine_pass 3449 → 3448、stale 4346 → 4347）
test('签名模块不在 algorithmHash 的清单里（app/lib/bridges/ 下没有它）', () => {
  const bridges = fs.readdirSync(path.join(fileURLToPath(new URL('../../', import.meta.url)), 'app/lib/bridges'));
  assert.ok(!bridges.some(f => /stroke-trends/.test(f)), bridges.join(' '));
});

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const catalog = read('data/catalog.json').characters;

// 合成的剖面：每条腿给直线标记、钩标记和首末测站中点
const leg = (straight, {hook = false, from, to} = {}) => ({index: 1, len: 10, straight, hook, stations: [{p: from}, {p: to}]});

test('角度归档：10° 档、20° 档（档心在 ±10、±30…），落在 (-180, 180]，恰在两档正中时向正向靠', () => {
  assert.equal(binAngle(-116, 10), -120);
  assert.equal(binAngle(-124, 10), -120);
  assert.equal(binAngle(-135, 20, 10), -130);
  assert.equal(binAngle(185, 10), -170);
  assert.equal(binAngle(-185, 10), 180);
  assert.equal(binAngle(180, 10), 180);
  assert.equal(binAngle(-180, 10), 180);
  assert.equal(binAngle(-175.1, 10), 180);
  assert.equal(binAngle(-90, 20, 10), -90);
  assert.equal(binAngle(-150, 20, 10), -150);
  assert.equal(binAngle(-97, 20, 10), -90);
  assert.equal(angleGap(-170, 170), 20);
});

test('直线腿只记整条方向，曲线腿记起收两个角度，差不到 15° 只记一个', () => {
  const flat = [[0, 0], [100, 0], [200, 0]];
  assert.equal(trendSignature(flat, {legs: [leg(true)]}).sig, '0');
  const tilted = [[0, 0], [100, -173], [200, -346]];
  assert.equal(trendSignature(tilted, {legs: [leg(true)]}).sig, '-60');
  // 每走 60 单位方向偏 8°（-120 到 -160）的弧：起笔窗落在 -120 档、收笔窗落在 -160 档，没有折角所以不是钩
  const bent = [[600, 900]];
  for (const d of [-120, -128, -136, -144, -152, -160]) { const a = d * Math.PI / 180, l = bent.at(-1); bent.push([l[0] + 60 * Math.cos(a), l[1] + 60 * Math.sin(a)]); }
  const t = trendSignature(bent, {legs: [leg(false)]});
  assert.match(t.sig, /^-1[0-3]0~-1[3-6]0$/, t.sig);
  assert.equal(t.legs.length, 1);
  // 微弯：-90 到 -98 落在同一档附近，只记一个
  const slight = [[0, 0], [0, -150], [-21, -300]];
  assert.equal(trendSignature(slight, {legs: [leg(false)]}).sig, '-90');
});

test('短腿只记直／曲，窗内取不到方向也只记直／曲', () => {
  assert.equal(trendSignature([[0, 0], [30, 0]], {legs: [leg(true)]}).sig, '直');
  assert.equal(trendSignature([[0, 0], [0, -30]], {legs: [leg(false)]}).sig, '曲');
  assert.equal(windowDirection([[0, 0], [50, 0]], [0, 50], [0.1, 0.1]), null);
  assert.equal(trendSignature([[0, 0], [1, 0]], {legs: []}), null);
  assert.equal(trendSignature([[0, 0]], {legs: [leg(true)]}), null);
});

test('各腿的分界：相邻两腿首末测站的中点离中线最近的点，下标单调', () => {
  const line = [[0, 0], [100, 0], [200, 0], [200, -100], [200, -200]];
  const legs = [{...leg(true), index: 1, stations: [{p: [20, 0]}, {p: [180, 0]}]}, {...leg(true), index: 2, stations: [{p: [200, -30]}, {p: [200, -180]}]}];
  assert.deepEqual(legCuts(line, legs), [0, 2, 4]);
  // 笔名里没有「钩」就不认钩：见下一个用例的钩形末腿；这一条末腿是直的竖，本来就没有钩
  assert.equal(trendSignature(line, {legs}, {hook: false}).sig, '0 > -90');
  assert.equal(trendSignature(line, {legs}).sig, '0 > -90');
  // 测站缺失：整条中线当一条腿
  const noStations = [{...leg(true), stations: []}, {...leg(true), stations: []}];
  const fallback = trendSignature(line, {legs: noStations}, {hook: false});
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.legs.length, 1);
  assert.equal(fallback.sig, '0~-90');
});

test('起笔头（第一条短曲腿）不算一腿', () => {
  const line = [[100, 800], [60, 700], [20, 600]];
  const stub = {...leg(false), len: 50, stations: [{p: [100, 790]}, {p: [95, 785]}]};
  const main = {...leg(false), index: 2, stations: [{p: [90, 780]}, {p: [25, 610]}]};
  assert.equal(trendSignature(line, {legs: [stub, main]}).sig, '-110');
  // 短而直的第一腿是真腿（如带一段横向起笔的竖）
  const straight = {...leg(true, {from: [100, 790], to: [95, 785]}), len: 50};
  assert.equal(trendSignature(line, {legs: [straight, main]}).sig, '-110 > -110');
  // 测站不全的剖面：整条中线当一条腿
  const partial = trendSignature(line, {legs: [{...leg(true), len: 50}, main]});
  assert.equal(partial.fallback, true);
  assert.equal(partial.sig, '-110');
});

test('钩：标了钩的腿只记「钩」，接在钩前面的腿收笔方向取 60%–80%', () => {
  // 横 200、竖 150 往下（靠近钩处略往左弯）、底部拐弯后向左挑
  const line = [[0, 0], [200, 0], [200, -40], [200, -90], [198, -130], [190, -165], [165, -178], [120, -180]];
  const legs = [{...leg(true), stations: [{p: [20, 0]}, {p: [180, 0]}]}, {...leg(false), index: 2, len: 150, stations: [{p: [200, -30]}, {p: [199, -125]}]}, {...leg(false), index: 3, hook: true, len: 80, stations: [{p: [195, -170]}, {p: [125, -180]}]}];
  assert.equal(trendSignature(line, {legs}).sig, '0 > -90 > 钩');
  const hook = hookTailStart(line.slice(1));
  assert.ok(hook != null && hook > 100, `钩起点 ${hook}`);
});

test('钩从末端认：剖面没标钩、竖与钩并在一条曲线腿里的横折钩同样记「钩」', () => {
  // 横 700，竖 700 往下，底部拐弯后向左上挑 150
  const line = [[100, 500], [800, 500], [800, 400], [800, 200], [800, 0], [790, -30], [760, -50], [720, -40], [690, -20], [660, -5], [600, 10]];
  const legs = [{...leg(true), stations: [{p: [120, 500]}, {p: [780, 500]}]}, {...leg(false), index: 2, hook: false, len: 850, stations: [{p: [800, 480]}, {p: [800, 20]}]}];
  const t = trendSignature(line, {legs});
  assert.equal(t.sig, '0 > -90 > 钩');
  // 笔名里没有「钩」就不认：整条曲线腿照常量起收两个角度
  const noHook = trendSignature(line, {legs}, {hook: false});
  assert.equal(noHook.sig.startsWith('0 > -90~1') && noHook.sig.endsWith('0'), true, noHook.sig);
  // 标了钩的长腿（并进了竖）把钩切下来，前面剩下的仍当一条腿
  const merged = trendSignature(line, {legs: [legs[0], {...legs[1], hook: true, len: 850, stations: [{p: [800, 480]}, {p: [620, 8]}]}]});
  assert.equal(merged.sig, '0 > -90 > 钩');
  // 渐渐放平的捺不是钩
  const na = [[0, 0], [50, -87], [150, -200], [300, -290], [450, -340]];
  assert.equal(hookTailStart(na), null);
  assert.equal(trendSignature(na, {legs: [leg(false)]}).sig, '-50~-10');
});

const measured = (char, i) => {
  // 产物在就用 data/reviewed 的，被撤回进复看队列而没了的（匮）用 legacy-strokes.json 里的旧产物
  const g = JSON.parse(fs.readFileSync(productFile(root, char), 'utf8'));
  return outlineMedianForStroke(g.strokes[i], catalog[char].sequence[i][0], g.medians[i]);
};
const trend = (char, i) => trendFor(measured(char, i), catalog[char].sequence[i][0]);

test('真实的笔：起笔被盖住的撇捺与自由起笔的同类，大 的捺带着一段横', () => {
  const sig = (char, i) => trend(char, i).sig;
  assert.equal(sig('木', 2), '-120~-150');
  assert.equal(sig('分', 0), sig('木', 2));
  assert.equal(sig('各', 0), sig('木', 2));
  // 来 的撇短而直，是另一种走势
  assert.equal(sig('来', 2), '-120');
  assert.equal(sig('木', 3), '-60~-30');
  assert.equal(sig('未', 4), sig('木', 3));
  const da = trend('大', 2);
  assert.equal(da.legs[0].text, '0');
  assert.equal(da.legs[0].start, 0);
});

test('真实的笔：横折钩 带不带钩标记都是同一类，竖弯钩 的弯在钩前', () => {
  const sig = (char, i) => trend(char, i).sig;
  assert.equal(sig('两', 2), '0 > -90 > 钩');
  assert.equal(sig('编', 8), '0 > -90 > 钩');
  assert.equal(sig('习', 0), '0 > -90 > 钩');
  // 横段末尾并进钩里的测站不取（D24）之后弯是平的：-90 > 0 > 钩
  assert.equal(sig('元', 3), '-90 > 0 > 钩');
  // 月 2 的产物中线换成按轮廓量的之后是「横 > 竖 > 钩」（旧中线上横竖没分开才是 -90 > 钩）；走势页那几组测试把 月 2 钉回旧类当第二个类的样例，这里按现行的算
  assert.equal(sig('月', 1), '0 > -90 > 钩');
});

test('算不出新中线的笔：签名为空并带原因', () => {
  const t = trend('匮', 1);
  assert.equal(t.sig, null);
  assert.match(t.reason, /中线退化/);
  assert.equal(trendFor(null).sig, null);
  assert.equal(trendFor(null, '横').reason.length > 0, true);
  assert.equal(TREND.startBin, 10);
});

// 只有中线、没有剖面时（画板上手画保存的中线），把中线自己切成腿当剖面用
test('手画的中线自己切腿：横撇是直 > 直，横折钩末腿记钩，弧线的撇是一腿曲，撇带弧度的横撇是直 > 曲；笔名不带钩不认钩', () => {

  const of = (line, name) => trendFor({line, profile: {legs: legsOfLine(line, name)}}, name);
  // 亸 6 在画板上保存的横撇：横走到右端、一小段拐角、撇下去
  const duo = of([[64, 346], [152, 345], [241, 345], [330, 345], [370.2, 346], [377.4, 335.2], [288.7, 258.7]], '横撇');
  assert.equal(duo.structure, '直 > 直'); assert.equal(duo.fallback, false);
  assert.deepEqual(legsOfLine([[64, 346], [152, 345], [241, 345], [330, 345], [370.2, 346], [377.4, 335.2], [288.7, 258.7]], '横撇').map(l => [l.straight, l.hook]), [[true, false], [true, false]]);
  // 拐角抹圆了的横折钩同样三条腿，末腿是钩
  for (const line of [[[100, 500], [400, 500], [400, 200], [370, 230]], [[100, 500], [400, 500], [398, 480], [396, 200], [366, 228]]]) {
    assert.equal(of(line, '横折钩').structure, '直 > 直 > 钩');
    assert.equal(of(line, '横折').structure, '直 > 直 > 直', '笔名不带钩：末腿只是普通一腿');
  }
  assert.equal(of([[500, 800], [470, 700], [420, 600], [350, 510], [300, 470]], '撇').structure, '曲');
  assert.equal(of([[100, 600], [300, 600], [310, 580], [250, 450], [200, 400], [150, 370]], '横撇').structure, '直 > 曲', '撇越写越平是一条曲腿，不再多切一刀');
  assert.equal(of([[500, 800], [500, 100]], '竖').structure, '直');
  assert.deepEqual(legsOfLine([[500, 800]], '竖'), []); assert.deepEqual(legsOfLine([[500, 800], [500, 800]], '竖'), []);
});

// 横的两类（用户 2026-12-14：一 1 是最常规的横，逊 3 更接近提）：直的横按轮廓截面宽拆成「常规横」「类似提」，只在结构键上分、签名不变
test('直的横按轮廓拆成「常规横」「类似提」：起粗收细、宽度沿笔单调收窄的是类似提（马、子、孔 一族部件里写成提的横）；常规横收笔有鳞或等宽', () => {
  assert.equal(taperKind(read('data/reviewed/一.json').strokes[0]), null, '一 1：等宽、收笔有鳞 → 常规横');
  assert.equal(taperKind(read('data/reviewed/栈.json').strokes[4]), null, '栈 5：等宽、收笔有鳞 → 常规横');
  assert.equal(taperKind(read('data/reviewed/且.json').strokes[2]), null, '且 3：等宽短横 → 常规横');
  assert.equal(taperKind(read('data/reviewed/逊.json').strokes[2]), '类似提', '逊 3：起粗收细 → 类似提');
  assert.equal(taperKind(read('data/reviewed/取.json').strokes[5]), '类似提', '取 6：起粗收细 → 类似提');
  assert.equal(taperKind(read('data/reviewed/骗.json').strokes[2]), '类似提', '骗 3（马 的横）：类似提');
  // 直的横才按这个拆：签名不变（逊 3 的中线是上扬的直腿，记 30），结构键换成类名
  const g = read('data/reviewed/逊.json');
  const m = outlineMedianForStroke(g.strokes[2], '横', g.medians[2]);
  const t = trendFor(m, '横', {variant: taperKind(g.strokes[2]) ?? '常规横'});
  assert.equal(t.sig, '30', '中线本身上扬 30°（更像提），签名照记'); assert.equal(t.structure, '类似提');
  const plain = trendFor(m, '横');
  assert.equal(plain.structure, '直', '不给 variant 时照旧');
  // 合成的横：左端粗、右端细 → 类似提；等宽 → null
  const bar = `M0,0 L400,0 L400,20 L0,60 Z`, even = `M0,0 L400,0 L400,30 L0,30 Z`;
  assert.equal(taperKind(bar), '类似提'); assert.equal(taperKind(even), null);
  // 朝左写的（主轴朝左）截面顺序倒过来：粗端在右才是起笔
  assert.equal(taperKind(`M0,0 L400,0 L400,60 L0,20 Z`), null, '左细右粗：起笔细、收笔粗，不是类似提');
});
