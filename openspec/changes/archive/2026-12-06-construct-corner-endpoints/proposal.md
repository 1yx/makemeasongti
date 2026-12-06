# Proposal

## Why

约定检查把口、日的角部错切判了出来，但生成侧只能修有现成端点对的那部分（27 字）；剩下的 78 字在该角没有原生端点对（圆角接点），验收侧拦得住、生成侧修不了。上次实验（`scripts/convention-validation/construct-corner.mjs`）按页面「新增端点」的函数试过自动构造，0/74 成功——内角点依赖原生端点表（43 字取不到）、外角点没用真正的切分点当桥端点（重切抛错）。切口的位置其实由约定完全确定：从洞的内角竖直切到外框边，把角块连衬线归竖。

## What Changes

- 新模块 `app/lib/bridges/corner-construction.mjs`：对「竖不到顶／不到底」命中，用洞的轮廓顶点定内角（不依赖端点表），在外框顶边（或底边）正上方取外角点，用 `splitPathAtPoint` 得到真正的切分点，经 `applyExtraEndpoints` 切开轮廓后把两点连成桥；构造→重切→校验（笔数、无提取错误、约定命中消失、栅格几何门禁）通过的才采用，记 `convention_repair{kind:'constructed'}`。
- 接入 `generate()` 的约定守卫：原生端点对的补刀先试，不成功再构造。
- 回归：夹具取 4 个无端点对的字（构造前后），全量回放 78＋24 字，记录修好数、失败原因分布。

## Capabilities

### New Capabilities

- `corner-endpoint-construction`: 在没有原生端点的角部按约定构造切点并补刀，带校验循环。

### Modified Capabilities

- `component-cut-conventions`: 生成侧的要求从「角部没有现成端点对的留给后续」改为「先试原生端点对，不成功则按约定构造切点，校验不过才保留」。

## Impact

- 代码：`app/lib/bridges/corner-construction.mjs`（新，计入算法哈希）、`generate.mjs` 的角部补刀分支、`corner-convention-repair.mjs` 不变。算法哈希变化，未验收候选过期后重建。
- 数据：约定回放里 78 字（无端点对）＋24 字（有端点对但补刀条件不达标）为验证集；修好的字重建后约定干净。
- 不影响已验收字（冻结）；构造只在最终结果违反约定时触发。
