---
name: ai-review-glyph-candidates
description: 按字表对候选字做 AI 视觉预审（多模态看渲染图）：出审图页 → 逐笔给 ok／wrong／unsure → 写进 reviews 文件的 ai_prescreen（不改人工 decision）→ 汇总表给人排看字顺序。参数是 charList 字串（那鳞）或 charList 文件（@文件，连写一行／一行一字都收）。用户说「AI review 这批字」「预审 那鳞」「按字表先过一遍」时使用。
---

# AI 预审（ai-review-glyph-candidates）

## 原则

- 预审是**分流**，不是验收：只写 `data/reviews/<hex>.json` 的 `ai_prescreen` 字段，`decision`／`confirmed`／`reason` 永不碰；`accepted()`、自动落盘、冻结产物都不受影响。按 y／n 仍是人的事。
- 记录绑的是判字时看到的那张图（产物指纹＝glyph＋bridges＋order＋reversed）：候选重建而图未变仍有效（汇总表「图未变」），图变了才过期（「图已变」）；没有产物指纹的旧记录只认 revision。`--write` 仍按 revision 拒写——出图与写回之间候选变了就重审。
- 看图的是你自己：每字一张审图页（左全字、右侧按桥端点聚簇取的交叉／接点放大窗），用 `read` 看；整图上会漏细节（锅 的口部、鳞 的米交叉都是放大后才看清），判定 wrong 必须能在某个放大窗里指出位置。
- **拿不准一律 unsure，不猜 ok。** 规则读字（`read.mjs`）与你看图是互补的两个读者，都不能单独放行。
- `read.mjs` 报了 `✗ 错笔 N`，默认整字 fail、该笔 wrong（把机器的机制与坐标抄进 issue）；只有能在放大窗里具体说出「该笔为什么没问题」才可改判。2026-11-28 一级 1155 字：机器报 ✗ 而我判 pass 的 58 字，人按 n 47 个（0.81）。反过来 `✓ 各笔名形一致` 不等于 pass：笔序错位（翰）、方向反（伸）它都不查。
- 人的 n 也会错：改判前先按放大窗复核一遍，别把人的一批 n 直接外推成规则（辶 ∧ 平捺 31 字的教训）。
- 每笔必核对起止：绿点（起）在运笔起点、红点（止）在终点——竖自下而上、横自右而左、撇从尖端起笔都是 wrong。判 pass 前逐笔看一遍起止点，不看就等于没审。
- 人按过 n 的 AI pass 字，复核后改判时用 model 标签 `glm-5.4 (agent reread after human n…)`，校准统计应剔除这类记录（它们借用了人的标签）。
- `pass` 能不能当「可优先人工复看」展示，由校准门决定：`--calibrate` 数「人对当前这张图的 y／n × AI 对同一张图的判定」四格表，门看准确率（AI 判 pass 里人按 y 的比例，下限 0.8）和样本数（至少 20）；不够时汇总表只展示 fail 与 unsure，pass 标明未展示的原因（未校准／样本不够／准确率不达标）。漏检率只作参考。
- 校准只计说的还是当前候选的退回（同候选，或图未变）。图已变的退回不计；旧记录只有中线指纹、中线未变的，`--calibrate` 单列成「仅中线未变待确认」——那些字你复看后按一次 y／n，新记录就带上产物指纹，变成可用的校准标签。`--calibrate` 的第一行先报对得上的字数，为 0 时比例是「未校准」，不要把旧记录撑起来的比例当误判率（2026-11-28 第一批：112 字里同候选 0 个，见 `openspec/changes/ai-prescreen-glyph-candidates/results.md` 7.2、8）。

## 流程

```bash
# 1. 出图 + 标记表（stale 的字会按页面流程重建；已审且 revision 相同的字自动跳过；每批默认 ≤20 字）
node scripts/candidate-inspection/ai-screen.mjs 那鳞 --prepare            # 字串
node scripts/candidate-inspection/ai-screen.mjs @/tmp/gsc-tier1-recheck-charlist.txt --prepare --limit 20
#    输出：每字的审图页 /tmp/ai-screen/<hex>.png、rev、机器状态、窗标题；逐笔中线起止；charlist-flags 与 read.mjs 的强判据行

# 2. 用 read 看每张审图页，对照标记表逐笔判定，拼成 JSON（笔号 1 起；name 可省，写了会校验）
node scripts/candidate-inspection/ai-screen.mjs --write '{
  "鳞": {"revision": "bdbfd359", "strokes": [
    {"stroke": 15, "verdict": "ok"}, {"stroke": 16, "verdict": "wrong", "issue": "横撇中线从横的右端起笔、横的左段没走到"}],
    "note": "米的交叉矩形完整；ヰ 的竖折横段穿过竖 20 已拿回来"},
  "那": {"revision": "d0438653", "strokes": [{"stroke": 1, "verdict": "ok"}, {"stroke": 6, "verdict": "unsure", "issue": "竖与横撇弯钩交叉处放大后仍看不清切刀"}]}
}'
#    revision 用 prepare 打印的前缀；候选已变化会拒写并提示重审；没给的笔按 unsure 补齐；整字判定由逐笔导出

# 3. 汇总表（fail → unsure → pass，过期／未审单列）
node scripts/candidate-inspection/ai-screen.mjs 那鳞 --summary [--calibration-threshold 0.8 --min-sample 20]
node scripts/candidate-inspection/ai-screen.mjs --calibrate      # 校准集＝人工记录 needs_review 的字；未审过时提示先跑 prepare
#    --summary 不带字表只打印校准行；要看整个校准集的汇总表，把字表传进去：
node -e "require('fs').writeFileSync('/tmp/gsc/calib-set.txt',require('fs').readdirSync('data/reviews').filter(f=>/^[0-9a-f]+\\.json$/.test(f)).map(f=>JSON.parse(require('fs').readFileSync('data/reviews/'+f,'utf8'))).filter(r=>r.decision==='needs_review').map(r=>r.char).join(''))"
node scripts/candidate-inspection/ai-screen.mjs "$(cat /tmp/gsc/calib-set.txt)" --summary
#    大批复看用 @文件 分批（每批 16 字左右），校准集字串见 results.md 指向的 calibration JSON
```

看完一批就写一批，不要攒：审图页在 `/tmp`，候选也可能在你看图期间被重建。

## 逐笔判定规则

| 看到什么 | 判定 |
|---|---|
| 区域形状与笔名不符（横成 T 形、竖带左臂、撇根粘在横上、一 region 两笔、两笔串位） | wrong，写清是哪笔并进了哪笔、在哪个窗 |
| 中线起止或方向与运笔不符（横撇从右端起笔、竖自下而上、折尖绕圈、笔尖落到邻笔衬线上绕圈） | wrong |
| 辶 的平捺从左下角起笔、先向上到角再向右（∧ 形） | **ok**——这个字体里捺的起笔衬线在左下角，左下角就是捺的起点，不是横折的终点。判断一段斜线归谁，先看起笔衬线在哪头，别按「捺应该从角上起」的想当然（2026-12-01 我据人的 31 个 n 把它当错笔改成了 fail，人复看后撤回） |
| 单段笔名（横／竖／撇／点／捺／提）的中线却多出一段长直线（竖先横 100px 再下、撇里带着竖干） | wrong，写明多出的是哪段、在哪个窗 |
| 两笔的段数／折位与笔名对调（横折无转折、相邻的横却带 90° 折） | 两笔都 wrong，写明对调 |
| 交叉处切刀位置可疑但放大后仍分不清归属；颜色相近分不出区域 | unsure，写清位置 |
| 人已按 n 而我复看仍找不到任何不对 | 先写 unsure（issue："人 n，复看未发现"）交人复看，不要维持 pass 与人的 n 顶着，也不要猜一个 wrong |
| 每一笔的区域、起止、方向都对得上笔名，交叉格与接缝合理 | ok |

汇总表里 `fail` 的字交给修字（`fix-glyph-candidate`），`wrong` 项的笔号与现象就是定位线索；`pass` 的字在校准达标时排在人前面优先按 y。

## 已知坑

- 审图页第 17 笔起用宽调色板（`wideColors`）并叠区域编号，`render.mjs` 的默认输出不变；缩略表 `sheet.mjs` 只用来找字。
- 候选 revision 在 prepare 与 write 之间变化（有人在页面上操作、批处理在重建）→ 拒写，重新 prepare 该字即可。
- `/api/review` 写人工决定时仍有效的 `ai_prescreen` 会随写保留；候选重建后旧记录不再随写。
