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
pnpm generate 从烹灌潜 --blind --out blind_demo
```

单次生成默认使用时间戳目录，也可指定 `--out trial1 -j 2`。已有目录不会覆盖。目录中可直接打开 index.html 查看彩色分笔、切口、中线和模板来源。glyphs 按字保存，graphics.txt 每行一字，包含待复核和被阻断的候选。summary.json 列出未生成、阻断、Node 像素差异和计数。每字 detail 记录初始候选桥、模板、投影范围、笔号及校正，最终边界以 glyphs 为准。以 -qa.json 结尾的文件保存浏览器与 Node 测量和验收判定。未出结果时命令返回非零，候选有复核提示或阻断时依然可以查看。

## 人工裁定

data/confirmed 保存人工确认替代原审核稿的 V2 产物。模板读取时优先采用与 index.json 校验值一致的确认稿，并跳过对应旧走势。data/reviewed 保留历史基准。对照页只在候选文件与确认稿哈希一致时移出待复核队列。

data/rejected/index.json 按候选哈希记录人工确认的错误。预览和重试流程会阻断该版本。历史机器判定保留，新版本单独评估。

## 生成流程

1. 读取 data/catalog.json 中的笔名、原始部件、局部笔号和结构骨架。v2 创建时缺少此目录，从 dev 补入，源版本和校验值记录在文件的 source 中。
2. 基础模板须同一版本机器通过且人工确认或 Pi 整字通过。生产环境还会读取下文的新版验收清单。历史稿同时核对 auto-status.json 的 machine_pass、人工确认标记和 reviews 的字形哈希。V2 稿核对 template-approvals.json 中的版本哈希，人工通过优先。普通生成逐字排除自身，同批其他字已通过审核的历史稿仍可参与匹配。当前字的全部笔画也从笔型比对中排除。重试沿用同一策略。对照实验用 `--blind` 排除整批输入，`@blind` 和 `@water` 自动使用整批排除。旧版盲测递归仍排除 3500 字，生产递归使用下文的 --quad 策略。
3. 解析结构层级，利用墨迹投影低谷、轮廓包围盒和多尺度图像匹配自动定位。当逐笔最小 IoU 低于 0.68 时，对有独立连通域的上下或左右结构尝试部件连通域对位。在两个部件各自的墨迹中选模板，误差相差不超过 0.035 时优先直接处在同一 IDS 位置且通过归属检查的模板。只采用唯一匹配、逐笔连通、逐笔 IoU 超过 0.75 且两组笔画分别覆盖原部件的结果。支持按不连续笔号还原包围部件。对氵的孤立点、冂的内部布局有部件级规则。没有逐字窗口、笔号补丁或手填桥坐标。
4. 光流对位后，迁移模板内切边，在实际字形凹角吸附或补桥。分面后按覆盖和连通性分配笔画。重建笔身，按局部几何修正肩部、交点和同向横画。校正前后要求局部墨迹并集一致。缺少同名折笔时用结构骨架提出引导并强制复核。
5. 选模板优先匹配结构子类。切分后按笔名与五维分类检查轮廓。图谱和生产检查共用 `bench/atlas_references.json` 固定的前五个不同字及笔号，每字一票。笔身分段对齐后比较双向笔缘距离与粗细。覆盖端沿原轮廓排除邻笔接缝，另测露出的边缘。剔除当前字、留出字和失效样本，不从后续样本补位。少于两个独立样本时进入复查。更新名单时同步登记参考笔画的指纹，再用 `.venv/bin/python bench/stroke_atlas.py` 重建图谱。
6. 有笔画不符时，保留原对位框和其他部件，优先改用另一子类重切。允许同类换样本兜底。一次切分最多试 10 次，只有问题笔数减少、没有新增问题笔或归属风险且墨迹并集不变才采纳。后续局部校正后再次核验。缺少独立样本或仍有不符时，只写 detail 诊断，不生成中线或入池。打开批次目录中的 `outlines.html` 可逐笔查看。
7. 恢复原轮廓的二次曲线，按笔画轮廓求中线，模板提供方向。复用 geometry 中的几何计算和验收判据。主测量使用 Chromium 的 1024 栅格，并保留 Node 对照。在需要时使用已有像素修正并记录补丁。
8. 未生成或有阻断时，尽可能换用其他多笔模板再试一次。仅当新候选无阻断、Node 缺墨和溢出各不超过 3 像素、每笔与投影模板的重合度至少 0.5 时替换。first 保留被替换的初稿，retry 存放重试结果。重试仍可能需要人工复核。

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

## GSC 一级字生产递归

在 v2 目录执行以下命令。相同运行名可以续跑，重新生成时使用新的运行名。

```sh
.venv/bin/python recursive.py --quad --out gsc1_quad3500 --width 500 -j 8
.venv/bin/python bench/quad_publish.py build/gsc1_quad3500
```

生产递归沿用已通过审核的历史模板，排除自身，按字和 SHA256 记录人工否决版本。`data/rejected/index.json` 中仍为 `needs_repair` 的字暂停整字模板资格，包括旧稿、其他版本和递归新增稿，仍可生成候选。修复经人工确认后解除该状态，原版本的哈希否决仍然生效。历史 Pi 判错仅作参考。每轮冻结模板池，复用前轮新增模板时校验文件哈希和来源轮次。新字须机器通过、归属检查无命中、双重核对无提示，且没有同版本否决。已有模板的字在当轮保留原版本，结束后可按下面的流程重新比较。对新增模板的匹配距离加 0.01，几何条件接近时优先选有审核依据的模板。不会把新模板作为笔型验收的参考样本。

结果保存到 `data/candidates/<运行名>/`。在该目录内打开 index.html 查看笔画、方向、四图与模板来源。plan.json 的 seeds 保存初始模板哈希，pool.json 只记录新增模板，lineage.json 记录每字使用的新增来源。复看、阻断与被否决的候选仍可查看。报告的历史确认稿对照只在生成后进行，不参与入池。历史库和正式审批清单均保留。

### 重新核对生产模板

```sh
.venv/bin/python bench/quad_promote.py build/gsc1_quad3500 --commit
```

在候选发布后执行。省略 `--commit` 只输出比对报告。该命令复查已生成的文件，保留原始轮次、审批记录和历史模板。在 `data/quad-templates.json` 写入生产可用版本，普通生成和下一次生产递归加载此清单。机器与双重检查都通过、无归属争议且没有人工否决的新增字可直接使用。明确写入 `data/confirmed` 的人工决定优先。

有旧模板时，对旧稿也执行双重检查。自动换稿现仅覆盖相邻两横倒序的情况，要求楷体对位提示异序、两横上下分明且投影重合、新稿互换后两笔中线精确一致、其余各笔中线偏移至多 2 个字体单位、各笔轮廓交并比至少 0.98。换稿决定绑定新旧文件的 SHA256，任意一端变化都不能套用旧决定。口字底横使用两侧竖段的内缘校验端点，短缺超过 12 单位时提示复看。

## GSC 一级字盲测递归实验

在 v2 根目录运行。用新的输出名开始一次实验，同名同计划重启会复用已完成的整轮。

```sh
.venv/bin/python recursive.py --out gsc1 -j 6 --width 500 --pi-review whole --kaishu
.venv/bin/python bench/gsc_control.py build/gsc1 -j 2
.venv/bin/python bench/gsc_report.py build/gsc1
.venv/bin/python bench/gsc_output.py build/gsc1 --export
.venv/bin/python tests/test_recursive.py
```

字表取自 data/catalog.json，按原顺序选 tier 为 1 的 3500 字。每轮生成和重试都排除整个一级字表的历史稿与走势。同一轮的字无法互相引用。首轮只使用一级字表外的合格模板。每轮结束后仅将机器通过、无阻断、归属复查无命中且 Pi 整字通过的候选加入模板池。未开启 Pi 时不回流。新模板从下一轮起按相同的部件和笔画索引参与匹配，读取时验证内容哈希。仅 Node 像素差异超限仍沿用现有浏览器验收口径，结果单列。

build/gsc1 的 poolNN.json 是各轮开始前的模板快照，pool.json 是最终可供复用的集合。lineage.json 记录选中的前轮来源和深度，首轮深度为 1。detail 内保留来源起笔号和目标笔号。compare.html 提供对照和来源跳转，index.html 包含全部候选。exposure.json 沿选中模板的笔号追踪与确认稿不一致的区域。被引用本身不能证明异常传播。

对照组排除 fixtures/blind.txt 和 fixtures/water.txt 中的字，选择有 confirmed 记录和对应文件的字，关闭模板回流。两组完成后才将结果与历史稿比较。严格达标沿用 bench/compare.py 的逐笔轮廓和方向指标。人工审核稿与已确认的自动稿分别统计。首轮没有递归机会，报告另列第 2 轮起的配对结果。

最后一个输出步骤去掉 --export 可只刷新页面。指定该参数时会新建 data/candidates/实验名 并保存 reports/实验名.json，已有目录不会被覆盖。候选包含复看和阻断项，保持与 data/confirmed、data/reviewed 隔离。

## 使用 Pi Agent 做视觉预审

Pi CLI 需可调用支持图片输入的模型。默认使用 zai-coding-cn/glm-5.4。脚本将本工作树 .agents/skills/ai-review-glyph-candidates/SKILL.md 作为系统提示，显式告诉 Pi 可以用 read 工具看图。每次在临时目录放置本批 PNG，禁用其他工具、项目上下文、扩展和会话保存。图片及预审提示会发送给所选模型。每张图包含全字、交点放大窗和单笔起止图。程序校验每张图的 read 成功事件、图片返回、逐笔判定数量和异常理由。

```sh
# 针对已有机器通过候选单独预审
.venv/bin/python pi_review.py build/gsc1 手练铁 --batch 3
# 新实验，逐轮调用 Pi，按笔号限制供体
.venv/bin/python recursive.py --out pi_trial --chars 手月阴拿 --width 2 --pi-review whole
# 复跑既有 GSC 评测集中的配对样本
.venv/bin/python pi_review.py build/gsc1 "$(.venv/bin/python bench/pi_trial.py build/gsc1 --list)" -j 2
.venv/bin/python bench/pi_trial.py build/gsc1
```

单独预审只写入实验目录下的 pi-read/，不会反向修改已有池。用 --pi-review whole 时必须每一笔都是 ok 才能作为模板。parts 作为兼容别名也执行整字准入，未指定该参数时关闭回流。模型切换分别用 --model 和 --pi-model。

批次 JSON 无效会拆成单字再审。若仍有缺失，当前轮暂停入池，同一命令可断点续跑。模型、审图、候选、笔名、桥、技能和提示变动会使预审缓存失效。旧池与新判定冲突时需使用新输出名。预审结果与人工审核记录隔离，不直接改变生产验收结论。配对试验刻意增加差异字占比，不能用来推算字库总体的错误率。

### 楷体参考图

可选参数 --kaishu 让 Pi 同时读取宋体审图和同字的楷体拆笔图。参考图仅用于看笔画归属、起止与方向，不能覆盖项目中的笔名、笔数和笔顺。缺少参考时记录为空并退回单看宋体。参考图和任务提示的指纹及两张图片的 read 回执保存在 pi-kaishu/。生成、验收、人工数据均不从楷体复制轮廓。

本机的 vendor/makemeahanzi/graphics.txt 来自 [Make Me a Hanzi](https://github.com/skishore/makemeahanzi)，共 9574 条。来源说明和 Arphic Public License 保存在同目录。vendor 目录不进 Git。新工作树可在根目录安装本次使用的数据。

```sh
mkdir -p vendor/makemeahanzi
cd vendor/makemeahanzi
curl -fL https://raw.githubusercontent.com/skishore/makemeahanzi/master/graphics.txt -o graphics.txt.part
echo 'a28c478b5178e98f67f510b2d52fde08a69dc664654ef43498253b9b764d46ee  graphics.txt.part' | shasum -a 256 -c - && mv graphics.txt.part graphics.txt
cd ../..
```

```sh
.venv/bin/python pi_review.py build/gsc1 手练铁 --kaishu --batch 1
.venv/bin/python recursive.py --out pi_kai_trial --chars 手心拿 --width 2 --pi-review whole --kaishu
.venv/bin/python pi_review.py build/gsc1 "$(.venv/bin/python bench/pi_trial.py build/gsc1 --list)" --kaishu -j 2
.venv/bin/python bench/kaishu_trial.py build/gsc1
```

比较页在 build/gsc1/pi-kaishu/index.html。比较前会验证两轮宋体审图逐字节相同，且已提供的参考图都有成功读取凭据。两次调用的批次组成、失败重试及模型随机性可能影响结果。

### GSC 单轮全量预审

对已经完成的轮次单独评估，包含机器复看和阻断字。传入轮次目录即可。默认递归模板准入仍须先通过机器验收。此命令不修改原轮次的模板快照或人工判定。

```sh
.venv/bin/python bench/pi_batch.py build/gsc1/round01 -j 4
.venv/bin/python bench/pi_round_report.py build/gsc1/round01
node bench/pi_flagged.mjs build/gsc1/round01
node tests/pi-round.mjs build/gsc1/round01/pi-kaishu
```

逐字图、Pi 读图凭据、异常笔号和交互页在轮次的 pi-kaishu 目录。reports/gsc1-round01-pi.json 保存分组统计和明细。判错与不确定均计入标记。只对有确认记录和对应稿件的字计算对照差异。字级标记和命中实际差异笔号分开统计，机器与 Pi 的双通过结果只供分析。

### 五维分类和参考标签

图谱、模板分类和新切分共用 `bench/stroke_dimensions.mjs` 与 `geometry/stroke-landmarks.mjs`。先从笔画轮廓提取端面和笔段截面，再用邻笔探测接缝。横折、横撇、竖折、竖提和竖折折钩用截面中心的方向与弯度分类。平捺的厚度按本笔左边界定位。竖头、竖尾分别测量。覆盖状态不改写基本形态。生产分类不按目标字覆盖推断结果。人工标注用于参考和回归对照，详见 [PRD](PRD.md)。

图谱中已确认的参考按 `bench/atlas_references.json` 和 `bench/atlas_reference_hashes.json` 同时核对笔号和版本。指纹由 `bench.stroke_summary.fingerprint(path, line)` 计算。确认标签与推断值不同的卡片标为「已标注」。新切分分类器不读取这两份文件。端部被覆盖时，两侧外伸按可见轮廓测量。垂竖的头部按右侧外伸量区分长、短、无衬线，下缘露出时另验回收高度和弧深。看不清衬线时才允许该端换组复核。裁切仍可用引导线定位，横折末端裁切前另查异常展宽。

用 `.venv/bin/python bench/check_dimensions.py build/批次名` 复算生产集分类，并在批次内生成 `dimensions.html`。页面区分自动推断与已确认标签。脚本另在同一轮廓下替换两套中线检验分类稳定性。旧版本轮廓库和递归进度不能直接用于新版，需新建批次。

### 分段参数化轮廓归纳

`engine/contour_model.py` 由图谱和生产共用。图谱的叠合图和代表样本仅供观察。生成时 `outline-bank.npz` 保存按确认名单对齐的向量轮廓，切分和最终验收按同一名单重算剔除目标字后的标准轮廓。

- 横垂折按笔身截面估算内折角。横长、竖长独立伸缩，保留横粗、竖粗和折角附近的尺寸。短横的覆盖裁切深度受本段长度限制。
- 齐横、垂竖、常规竖钩和类似竖按笔身轴线对齐。三角衬线和钩部另设伸缩区，主体另查尖刺。
- 横撇、横折钩、竖折由 `engine/fold_rules.py` 定位内折角，沿横身取 9 个截面，沿另一段取 13 个截面。竖折旋转半周反向测量。每个笔名和五维组合分别统计粗细、方向、弯度、局部转角和折肩尺寸，露出的钩另测回伸、高度和展宽。横撇尾部被覆盖时只比较横段和折肩。容差依据中位数、绝对偏差和各特征的经验上下限。表中实测值超出范围时标红。
- 撇按自身轮廓长轴投影跨度和距收笔端约 15% 的宽度区分长短。覆盖状态独立计算，人工标记优先。
- 笔名为撇的长撇、短撇、左酉撇由 `engine/pie_rules.py` 直接测量。裁掉已覆盖端后，识别两侧边缘和衬线根部。沿本笔左缘弧长的 5% 至 95% 取 11 处，沿法线找实际右缘，缺测留空。宽度规则来自该组逐站中位数和离散程度，允许近线性渐细。根据前三站宽度比的中位数，在 0.76 到 1.17 倍内整体调整参照范围。另查两侧局部转角、反向弯折、露出的切面及衬线回收。笔名为平撇的样本仍走原有模型。
- 仅有一笔撇因笔缘转角异常被拦时，可尝试消除横画内部的三角尖刺。要求两侧切线连续、尖刺已被横画完整覆盖、全字墨迹并集保持一致、全部笔画通过且没有归属风险。
- 横倾折、常规撇折和常规竖弯钩保留两端的局部尺寸。其余单曲线和多折形态依类别使用主轴、周长或双轴跨度对齐，复杂转折尚未逐个建模。

除撇、横撇、横折钩和竖折以外，每条闭合笔缘按弧长取 384 点，沿环形序列校正起点，在局部区间内找对应点。标准轮廓取坐标中位数，容差带根据各点距离的中位数、中位绝对偏差和容差下限确定。对目标轮廓和标准轮廓双向检查，记录超出容差的平均值与最差局部连续区间。页面分数为校正后距离除以 100，不能换算为正确率。

在生产模式生成后执行 `.venv/bin/python bench/check_contours.py build/<批次名>`，逐笔剔除自身并验证固定名单。批次下的 `references.html` 可查看差异和对齐后的笔缘，`reference-check.json` 保存数量和笔号。

### 笔型反向验证

`generate.py` 会在输出目录生成 `stroke-bank.npz`。样本只来自已确认通过的字，按运行策略排除样本。生产模式在逐笔计算距离时剔除当前字的全部样本，盲测建库时排除整批输入。GSC 盲测递归实验排除全部 3500 字，后续晋级的候选可以提供生成模板，但不能参与判定笔型。每次初次生成会重建样本库，切分和复查共用同一份，重试会核对留出集。

1. 对每笔的轮廓做平移和尺寸归一化，用 24 × 24 灰度覆盖差和宽高比差查找最接近的同名笔画，供局部归属调整时使用。距离越小越接近，不能换算成正确率。
2. 检查分离区域和边缘异常。沿轮廓两端切线找出偏离局部走势的区域。只有邻笔提供了几何证据、笔画合并后的墨迹不变时才重新分配。孤立的转角可能是合法钩、折或衬线。
3. 若候选仍有疑点，重新尝试对位。要求替代方案逐笔连通、总墨迹不变、整字笔型距离下降，并限制单笔退化。选择依据保存在 `detail/<字>.json` 的 `matches[0].shape_retry`。
4. 中线、曲线和像素修复完成后，再检查序列化的轮廓。结果在 `detail/<字>-qa.json` 的 `shape_checks`。复用切分阶段的五维归纳轮廓，另查碎片和局部接缝。无法自动解决的笔型疑点标为 `stroke_shape`，进入复看并暂停自动入池。

用现有的首轮、独立组和三点水组输出评估检查器。以下命令需要本地已有 `build/gsc1_recut`、`build/ownership500`、`build/ownership52` 和 `build/gsc1/plan.json`。

```sh
.venv/bin/python bench/shape_eval.py
.venv/bin/python bench/shape_recheck.py --run
```

`reports/shape-guard.json` 统计同名轮廓和碎片检查单独标记的笔号。逐笔对照只按轮廓 IoU 是否低于 0.90 计数，另列局部归属规则命中。未确认的字不进入准确性统计。`reports/shape-recheck.json` 比较独立组中被任一检查标记的字重跑前后的结果，包含其他切分规则调整的影响。

## 中线与整字核对

正式生成在轮廓验收后、重试和模板准入前执行 `engine/quad_audit.py`。结果保存在每字 `detail/<字>-qa.json` 的 `quad_checks` 下，候选页可按笔顺、方向或字形重建筛选。

- 将宋体与 Make Me a Hanzi 楷体中线分别归一化，按弧长采样 32 点，以正反两种方向计算距离，再对整字做一对一匹配。对应笔号不同、反向更近且首尾方向相反时分别提示复看。楷体不参与生成。
- 用等宽笔迹重建宋体，和 Chromium 渲染的 Heiti SC 黑体原字比较双向距离、交并比和连通结构。再用宋体本笔轮廓检查漏段、越界，检查收笔是否沿原路折返。字体差异、缺少参考仅提示复看。中线退化、显著越出本笔才触发新阻断。
- 需本机安装 Heiti SC，并提供 `vendor/makemeahanzi/graphics.txt`。保留机器通过且人工或 Pi 通过的模板准入条件。上述脚本不会生成 Pi 通过记录。

在 v2 根目录，对已生成的前 1000 字候选复现实验。反例仅在内存中修改中线，排除新检查已提示的原样本，单笔字跳过换序和跨笔。报告的旧队列来自 gsc1_strict1000 的历史结果。

```sh
.venv/bin/python bench/quad_challenge.py build/quad1000
.venv/bin/python bench/quad_report.py build/quad1000 data/candidates/quad1000
```

### 在图谱中审核

运行 `.venv/bin/python bench/dimension_review.py dim3` 后，打开[图谱详情](http://localhost:4412/data/candidates/stroke_atlas/index.html#醇-13)。本次审核和同批差异页共用 `data/dimension-reviews/dim3.json`。每次选择立即按笔保存，切分错误按整字记录。保存后同步图谱分组、计数和归纳轮廓。原分类保留在详情页。归纳只使用指纹一致的固定样本，每组优先保留原样本，转入样本补足至多五个不同字。驳回的整字仍可查看和撤销，不参与归纳。新建生产轮廓库时读取同步后的图谱。
