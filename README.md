# 宋体笔画生成 V2

本工作树的主入口是 `pnpm generate`。输入汉字，输出带有笔顺、方向、中线、轮廓和验收记录的候选。生成过程只读本工作树的 data，结果进入 build。旧引擎只在手动运行对比命令时加载。

## 安装和生成

使用 Python 3.11、uv、Node.js 和 pnpm。在 v2 根目录执行以下命令。

```sh
uv venv --python 3.11
uv pip install -r requirements.txt
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm generate 从烹灌潜
```

单次生成默认使用时间戳目录，也可指定 `--out trial1 -j 2`。已有目录不会覆盖。目录中可直接打开 index.html 查看彩色分笔、切口、中线和模板来源。glyphs 按字保存，graphics.txt 每行一字，包含待复核和被阻断的候选。summary.json 列出未生成、阻断、Node 像素差异和计数。每字 detail 记录初始候选桥、模板、投影范围、笔号及校正，最终边界以 glyphs 为准。以 -qa.json 结尾的文件保存浏览器与 Node 测量和验收判定。未出结果时命令返回非零，候选有复核提示或阻断时依然可以查看。

## 人工裁定

data/confirmed 保存人工确认替代原审核稿的 V2 产物。模板读取时优先采用与 index.json 校验值一致的确认稿，并跳过对应旧走势。data/reviewed 保留历史基准。对照页只在候选文件与确认稿哈希一致时移出待复核队列。

data/rejected/index.json 按候选哈希记录人工确认的错误。预览和重试流程会阻断该版本。历史机器判定保留，新版本单独评估。

## 生成流程

1. 读取 data/catalog.json 中的笔名、原始部件、局部笔号和结构骨架。v2 创建时缺少此目录，从 dev 补入，源版本和校验值记录在文件的 source 中。
2. 检索 reviewed 中带 reviewed_pass 或 automatic_pass 的模板。整批目标字同时排除出模板库和走势统计，分进程与重试保持相同排除名单。同一字在不同批次中可选模板可能不同。
3. 解析结构层级，利用墨迹投影低谷、轮廓包围盒和多尺度图像匹配自动定位。支持按不连续笔号还原包围部件。对氵的孤立点、冂的内部布局有部件级规则。没有逐字窗口、笔号补丁或手填桥坐标。
4. 光流对位后，迁移模板内切边，在实际字形凹角吸附或补桥。分面后按覆盖和连通性分配笔画。重建笔身，按局部几何修正肩部、交点和同向横画。校正前后要求局部墨迹并集一致。缺少同名折笔时用结构骨架提出引导并强制复核。
5. 恢复原轮廓的二次曲线，按笔画轮廓求中线，模板提供方向。复用 geometry 中的几何计算和验收判据。主测量使用 Chromium 的 1024 栅格，并保留 Node 对照。在需要时使用已有像素修正并记录补丁。
6. 未生成或有阻断时，尽可能换用其他多笔模板再试一次。仅当新候选无阻断、Node 缺墨和溢出各不超过 3 像素、每笔与投影模板的重合度至少 0.5 时替换。first 保留被替换的初稿，retry 存放重试结果。重试仍可能需要人工复核。

## 回归和对照

在没有同名 build 子目录的工作树运行。已有结果可直接执行测试和比较，重跑前另存原目录。fixtures 中是冻结名单，bench/sample.py 可从审核记录重新抽样，数据变化后应建立新的评测版本。

```sh
pnpm test
pnpm generate @water
pnpm generate @blind -j 4
pnpm baseline
pnpm compare
pnpm test:results
```

只有 baseline 需要同机旧工作树，默认路径为 ../dev，也可以设置 LEGACY_ROOT。此次使用 dev 的 0137b4083。旧版调用 generate(input, entry, models)，不传历史草稿、手工桥、成品或额外参考中线。这个基线衡量默认生成核心，无法代表旧服务接入人工修正之后的表现。V2 使用了其他字的审核模板。

比较程序在生成结束后才读取目标字的人工稿。在 512 栅格上按同笔号计算轮廓交并比，用中线两端正向和反向距离之和判断方向。笔数或中线数量不符的字全笔记零。严格达标要求所有笔交并比至少 90% 且方向全部一致。机器验收独立于这个标准，不能直接当作入库许可。只有数量完整、严格达标字数、平均交并比、达到 90% 的笔数和正确方向笔数五项均不低于旧版时，比较报告的 promote 才为真。

打开 build/compare.html 可以并排查看旧引擎、人工审核稿和 V2，筛选退步、提升及机器漏报。报告保存在 reports。测试覆盖名单、模板隔离、笔序槽位、四处肩部、交点和横画校正、预览页交互。当前范围限于生成、候选预览与对照，未迁移旧审核后台，也不会改写正式审核记录。

## GSC 一级字递归实验

在 v2 根目录运行。用新的输出名开始一次实验，同名同计划重启会复用已完成的整轮。

```sh
.venv/bin/python recursive.py --out gsc1 -j 6 --width 500
.venv/bin/python bench/gsc_control.py build/gsc1 -j 2
.venv/bin/python bench/gsc_report.py build/gsc1
.venv/bin/python bench/gsc_output.py build/gsc1 --export
.venv/bin/python tests/test_recursive.py
```

字表取自 data/catalog.json，按原顺序选 tier 为 1 的 3500 字。每轮生成和重试都排除整个一级字表的历史稿与走势。同一轮的字无法互相引用。首轮只使用一级字表外的合格模板。每轮结束后用最终验收结果筛选，要求机器通过、无阻断且笔画归属复查无命中。新模板从下一轮起按相同的部件和笔画索引参与匹配，读取时验证内容哈希。仅 Node 像素差异超限仍沿用现有浏览器验收口径，结果单列。

build/gsc1 的 poolNN.json 是各轮开始前的模板快照，pool.json 是最终可供复用的集合。lineage.json 记录选中的前轮来源和深度，首轮深度为 1。detail 内保留来源起笔号和目标笔号。compare.html 提供对照和来源跳转，index.html 包含全部候选。exposure.json 沿选中模板的笔号追踪与确认稿不一致的区域。被引用本身不能证明异常传播。

对照组排除 fixtures/blind.txt 和 fixtures/water.txt 中的字，选择有 confirmed 记录和对应文件的字，关闭模板回流。两组完成后才将结果与历史稿比较。严格达标沿用 bench/compare.py 的逐笔轮廓和方向指标。人工审核稿与已确认的自动稿分别统计。首轮没有递归机会，报告另列第 2 轮起的配对结果。

最后一个输出步骤去掉 --export 可只刷新页面。指定该参数时会新建 data/candidates/实验名 并保存 reports/实验名.json，已有目录不会被覆盖。候选包含复看和阻断项，保持与 data/confirmed、data/reviewed 隔离。
