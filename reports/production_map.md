# v2 宋体笔画全库生产链与迁移边界

本说明梳理 v2 在 2026-12-27 使用的生产链。各阶段数据保留当时的版本和批次，最终以 [全量验收与还原说明](gsc_v2_full.md) 和 [核对结果](gsc_v2_full.json) 为准。

下文用 `V2` 表示本工作树根，`REPO` 表示包含 `app/lib` 与原始 `vendor` 的上层仓库，`CSV` 表示用户的 `gsc_db.csv`。未标根的路径相对 `V2`。用 `OVERLAP`、`SOURCE`、`BOOK` 分别指 `build/gsc_overlap7917`、`build/dual_current` 解析后的目录、`build/book_11062`。

## 先区分三种复现目标

|目标|入口与需要保留的材料|能得出的结论|
|---|---|---|
|重新生成候选|字表、原墨、结构、当前引擎、经版本校验的基础模板及参考库。先做交集，再用冻结池扩表，或单独从头测试生成率|衡量算法能力。更换引擎、种子或参考样本均可能改变候选|
|重放当前全库|历史批次、已落盘候选、完整父子版本关系及必要的人工选择记录。通过 `current.Inventory.candidates()` 汇集|恢复特定版本。切分成功率需另行统计，不能用重放覆盖率代替|
|验证及导出|按 CSV 排序的已选文件、原始字体墨迹、外部参照、独立规则、带标注的回归样本、与文件 SHA 对应的证据|核对冻结版本是否具备发布条件。只有 `edition.py --require-pass` 要求全表均通过|

最容易在迁移中遗漏的是前 7,917 字的初跑环境和后续人工选稿。单字入口 `pnpm generate` 对应 `generate.py:298–345`，包含普通及局部重试和预览打包。全库的 `bench/book/produce.py` 只接受 `extra.txt` 的子集。两者都不会自动还原现有 11,062 字成稿。

## 从数据到成稿

### 一、原墨、结构、笔顺和模板

- 源墨来自 `REPO/vendor/wenjin/ttf`，由 `REPO/app/lib/font-extract.mjs` 读取。结构来自 `REPO/app/lib/repertoire.mjs`、`REPO/vendor/hanzi-chai-repertoire/repertoire.json.deflate` 和 `REPO/vendor/hanzi-chai/packages/hanzi-chai/src/classifier.ts`，再经 `geometry/skeleton.mjs` 展开。基础 `data/catalog.json` 含已有模型和两个输入指纹。原字按十六进制码位写入 `data/font-inputs/<hex>.json`。应保留字体文件清单、版本、字形来源和提取参数。原字本身的异常应附原墨证据单列，避免在切分阶段悄悄修字。
- `bench/book/prepare.py:15–53` 校验 CSV 单字唯一性、规范 TSV 的总表序号、合法码、笔数与前 8,105 行顺序。规范表为 `REPO/vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv`。`expand.mjs` 核对结构源 SHA、已有原墨一致性、规范字笔顺与笔数，补缺失模型。表外 2,957 字的对照码还需 `BOOK/order-reference.json`。导出标为 `order.tsv`，可用 `bench/book/order_reference.py` 根据固定版本重建，并对照[外部来源清单](reference_sources.md)。表外与 MMH 无交集是两个不同的集合。
- `engine/admission.py` 的 `historical → templates → production_seeds` 读取 `data/auto-status.json`、`reviewed/`、`reviews/`、`confirmed/index.json`、`template-approvals.json`、`quad-templates.json` 及索引指向的稿件。连同 `rejected/index.json`、`rejected/versions.json`、`dimension-reviews/dim3.json` 保存版本否决与可用范围。只复制几个索引无法复建模板池。
- `engine/transfer.py:27–82` 读取 `stroke-trends/index.json`、结构和迁移模板。递归模板额外依赖 `pool.json`、旁边的 `quad-veto.json` 及 `glyphs/`，并核对来源和当前批次排除。`shape_guard.py` 生成 `stroke-bank.npz`。`outline_bank.py`、`outline_labels.mjs`、`bench/stroke_summary.py`、`bench/stroke_dimensions.mjs` 读取 `data/candidates/stroke_atlas/{atlas,summaries}.js`、`bench/atlas_references.json` 和 `bench/atlas_reference_hashes.json` 生成 `outline-bank.npz`。迁移模板、笔形库、逐笔轮廓参考样本是三类材料，准入与去自身规则各自保留。

### 二、7,917 字验证集与递归

1. 初始名单为 `gsc_makemeahanzi.txt`。历史 `OVERLAP/core.txt` 有 6,866 字，`extra.txt` 有 1,051 字。原始脚本位于被忽略的 `OVERLAP/{prepare.mjs,run.py,run_extra.py}`。前者补结构及原墨，后两者分别依赖 `frozen/` 与 `extended/` 工作环境、已备的两份 NPZ 和输出目录。入口迁移见 `bench/book/overlap/README.md`。独立验收逐字汇总的初始 MMH 对照数为 7,917。
2. 两路初跑均以 `split.project(strict=True)` 为核心，旧 QA 只处理已有轮廓的稿。`reference_rounds.py:sources` 从两个名单及同名目录取稿，也支持单个普通生成目录。`runtime` 选用扩展原墨和目录结构，同时加载当时工作树的引擎。`build_base` 建库，`engine/reference_pool.py:expand` 计算逐笔参考准入，保存各轮选择与批次版本。
3. `dual_rounds.py:104–193,272–398` 沿 `plan.json`、`results.json` 验证父计划及来源，按上轮已完成的合格版本扩迁移模板。新增模板的分类索引和参考样本的准入分开做。每轮固定池，调用 `generate.generate(..., strict=True)` 仅重跑未通过者。达到轮数上限、无新增样本和模板或全部通过即停。重复迭代能扩大检索范围，无法单靠轮数解决断笔、归属错误和外部证据短缺。
4. `admit.py`、`admission_bank.py`、`incremental.py` 处理另行生成或订正的增量，重新核对后发布新目录并切换 `dual_current`。应按真实路径及 `summary.json` 识别池版本。核对时 `SOURCE` 为 `build/dual_round10_inc03`，汇总轮号为 11，冻结池位于 `round11/`，含 4,466 份递归模板。目录名里的 10 无法确定应读的轮号。

|此快照的旧状态|字数|迁移含义|
|---|---:|---|
|通过|7,018|仍需新独立复验|
|切分待复核|239|从旧 `detail.review_outlines` 或重切另行补稿|
|四象限待复核|177|有稿，需要检查外部笔位或方向|
|验收待复核|429|有稿，需要重新测量|
|阻断或证据不足|54|保留原始疑点|
|共计|7,917|未通过 899，已存在稿件路径 7,678|

### 三、扩到 11,062 字

- 从 `V2` 运行 `python -m bench.book.prepare "$BOOK" --repo "$REPO" --source "$SOURCE" --csv "$CSV"`。输出目录须为新目录。准备程序写 `input.json`、`extra.txt` 和 `plan.json`，复制引擎、几何、bench 及 `generate.py`，以符号链接复用其余数据和依赖。它扩展原池的目标角色，复制笔形库，仍引用原池本体。此处 `BOOK/extra.txt` 有 3,145 字，与交集初跑中的 1,051 字含义不同。计划中的 11 项笔数差异需追踪，不能改写 CSV 消掉差异。
- 进入 `BOOK` 工作目录后，`python -m bench.book.produce --out first` 逐字写 `detail/`、可用的 `glyphs/` 及原子 `done/` 标志。默认首稿模式，`--layouts` 扩展布局搜索，`--deep` 还会尝试更昂贵的投影、分面、接缝和锚点重切。额外的 `--keys` 必须落在新字集合内。不同搜索模式需分目录，避免旧 `done` 跳过本轮。
- `engine/split.py:1836–2023` 的严格检索按可用的 P0、笔序、走势、空间和区域路线尝试。`bench/strict_ids.py` 和 `bench/attached_bars.py` 实际参与严格切分。引擎依据原墨和模板布局、交点、分面归属、局部接缝以及切分检查选择候选。未过切分检查保留 `review_outlines`，通过后才输出带初始引导线的稿。切分检查、五维特征或候选名次只用于生成。
- `python -m bench.book.finish first final` 或以相同接口处理其他已切批次，例如 `layouts → recovered`。它检查 `done.cut` 与 detail SHA，复制后运行 `engine/finalize.mjs` 恢复曲线、重求中线及方向，调用 `generate.verify_batch` 和 `engine/verify.mjs`，随后执行 `engine/audit.py`、`engine/quad_audit.py:audit_batch`。旧浏览器检查可能修改笔边及中线，故成稿指纹须取最后写盘版本。此处的 `done` 表示检查完成，不能代表独立验收通过。

### 四、重放、通用修订、人工选稿

|环节|实际行为|迁移界限|
|---|---|---|
|初版汇合| `bench/book/current.py:281–301,350–378` 从旧结果排除切分待复核，再按固定次序叠加 `solid`、`final`、`recovered` 等历史目录。前三者用 QA 文件或 done 识别，其余主要从 `records.json` 和保存文件确定，含 `review4` 的历史兼容逻辑|保存解析后的基线文件和来源台账。早期覆盖并非全部受父 SHA 保护，不能凭目录名排序还原|
|后续版本| `current.py:160–205` 对 `review9+`、`order6+`、`shapes*`、`changes*` 收集有改动的父子 SHA，核对文件指纹后沿唯一分支追踪。分叉和循环保留冲突|保留父文件、子文件、改动记录和冲突。清单 `manifest.json` 只是一份路径快照，需要独立内容索引|
|批量几何候选| `revisit_stems.py` 调用 `engine/intersecting_stems.py` 和 `corner_assignments.py`。`path_revision.py` 调用 `engine/retrace.py`。另有 `draft_shapes*_geometry.py`、`review_join.py` 等可提取局部通用算法|保留几何条件、对照测试、父子指纹和重测。注意 `revisit_stems.py` 写 `proposal=True`，`finish.py` 读取 `cut`，当前两接口不能直接拼接。需保留独立候选测量步骤|
|旧稿补全与人工选择| `draft_candidates.py` 从失败 detail 组装隔离稿，`draft_edit.py`、`draft_*_publish.py`、`review_apply.py`、`review_*_edits.json`、`order_*.py` 等包含批次注记、候选选择、签名修订或外部资料整理|按用途拆分。按字和笔号读取的修订仅作特定父版本重放或回归样本。不得在新输入命中时跳过推断直接套用|
|合并与旧版重测| `merge.py` 核对父 SHA、候选 QA、笔数及墨迹并集后记录修订。`postflight.py` 在隔离副本重放旧检查，记录是否改稿|重新持久化或改动后重算 SHA，不沿用上版通过结论。旧 QA 与修订日志均不作为独立通过依据|

### 五、独立检查与导出

1. `python -m bench.book.current "$BOOK" --write "$BOOK/manifest.json"` 按字表顺序写路径映射。独立复查在 `BOOK` 使用同一冻结清单。固定模块搜索路径，避免工作树和快照各加载半套代码。
2. `independent.py` 从成稿、原墨、笔顺码和 `order2/vector-aligned/` 检查几何及逐笔位置。`screen.mjs` 对比 100×100 的直接渲染和 400×400 降采样，输出 `screen/`、`masks/`。`bulk_quad.py` 使用黑体、文楷和固定优先顺序的外部轨迹，先取 MMH，再考虑 AnimCJK。另由 `kage_check.py` 检查外部骨架。参考动画与印刷材料存在字形或地区差异时保留证据和疑点。
3. `witness.py` 汇合 `inspection/`、`screen/`、`quad/`、`kage-check/` 及其他独立规则。使用 `contrast.py`、`replay_contrast.py`、`activate.py`、`qualification.py` 检查人工确认及历史驳回样本，逐笔比较误拦、误放和已知问题检出。`saved-vectors-v1` 模式核对原墨、掩膜、四路证据、版本 SHA 和独立测量。保持这些代码与切分选优分开，保留历史对照和版本签名。
4. `bench/book/edition.py` 按 CSV 顺序写 `editions/<版本>/` 的 `graphics.txt`、`glyphs/<hex>.json`、`index.json`、`characters.txt`、`pending.csv`、`evidence.jsonl`、`evaluation.json`、`summary.json` 并交叉回读。默认允许含待复核的快照。发布全表需 `python -m bench.book.edition "$BOOK" "$EDITION" --require-pass`。`site_release.py` 负责网站分组发布，另有安装操作，不能代替全库导出。

抽查的 `editions/draft-05/summary.json` 共 11,062 字、133,685 笔，10,911 字通过、151 字待查。后续 `witness-active.json` 指向 `independent-06`，同版 `witnesses.json` 记 11,062 字已测、10,994 字无问题。两个汇总对应不同版本，后一数字还需与当前清单、签名及冲突状态联查，不能等同最终发布量。

## 迁移清单

|优先级|要做的事|原因|
|---|---|---|
|必备源码|显式纳入 `bench/book/` 中生产与独立复验的入口、`engine/split.py` 变动、`engine/{corner_assignments,intersecting_stems,retrace}.py`、新增回归夹具与测试|历史 `OVERLAP` 的 split、transfer 与现版 SHA 不同。重验应锁定所用版本和工作目录|
|必备输入|冻结 CSV、规范 TSV、原始字体及许可信息、结构源、基础 data 的可达文件、模板及图谱、核对后记录每个清单的 SHA| `vendor/` 与 `build/` 被忽略，`REPO/vendor` 和 `V2/vendor` 分属不同位置。允许只在本地持有的资产应提供相对路径、来源、版本和校验方法|
|复跑递归|保留初跑名单、两组生成详情与稿件、各轮 `plan/results/summary`、`selection`、`banks`、`pool`、`quad-veto`、NPZ、递归模板文件及父批次|单独的 `dual_current` 是链接。只复制一份最新结果无法恢复被引用的旧模板、角色和来源检查|
|重放现行稿|冻结按原始码位索引的基线及选定文件，以逻辑批次 ID 和相对路径保存来源、父 SHA、子 SHA、冲突与待核项。若需重做旧 QA，另存原始 detail| `plan.source/pool/hashes`、旧结果 `folder`、`manifest.json` 含机器路径，复制目录不会自动迁移。旧证据保留原字节，另建路径映射|
|独立复验|保留 MMH `graphics.txt`、`data/kai-patches.json`、AnimCJK 四个地区文件、`external/kai/regular.ttf`、Heiti SC 与浏览器版本、GF 原 PDF 与对位结果、`order-reference.json`、GB/T 附录 B/C 及识别源、KAGE 与手工标注外部资料|按 `witness.version()` 及各子模块的文件依赖逐项固定，含 `visible-standard/`、`external/printed/`、`external/kage/`、独立参照来源映射。外部示意笔形只可作为运动证据。印刷提取另需 Poppler 相关命令|
|回归与发布|保留 `contrast/` 中旧样本、标注笔号、对照签名、`witness-active.json` 和版次清单，锁定 Python、Node、依赖、Chromium、操作系统字体环境|统计定义与检查版本同步变化，只有相同输入和检查版本的数字才可直接比较|

### 应从常规生成流程剥离的内容

- 旧 `recursive.py`、盲测及专题试验、`bench/hook_trials.py`、`bench/horizontal_bridges.py`、旧 `OVERLAP` 的单字恢复脚本、进度和试验发布程序可存档。保留被实际导入的 `bench/strict_ids.py`、`attached_bars.py`、图谱和分类依赖。不要按 `bench` 目录整体删减。
- `live.py`、`live.html`、进度卡、图板、局部放大和 `*_plates.py` 等是观察工具。保留必要证据生成器及测试，缓存、日志、临时截图可从运行依赖中去掉。
- `draft_shapes9*` 至 `draft_shapes11*`、部分 `order_*` 是外部证据的生产或核对工具。`reference_atlas.py` 负责检验来源、笔位与版本。保留可追溯记录，避免用成稿相似程度选参照。
- `review_*_edits.json`、人工候选编号、指定批次的 `queue.json`、历史 SHA、局部笔号和问题名单只属于归档、分流、重放或回归。避免将历史“通过”或旧版排除记录接到新验收上。

### 需要先消除的耦合

1. `prepare.py` 默认取用户主目录里的 CSV，并假定 `REPO` 在上两级。`current.py`、`contrast.py`、`screen.mjs`、`official.py` 依赖工作区层级，多个 `draft_*`、`order_*`、`review_*` 固定旧快照名及批次。统一传根目录和输入清单。注意 `generate.py` 导入时会切换到自身目录。
2. 早期 `<字>.json` 在规范化文件系统上可能使不同码位重名。使用 `artifacts.file_key` 或全部十六进制码位路径，读取时核对原始 `char`。不规范化 CSV 中的字符，也不合并兼容字。
3. `engine/rejected_layout.py`、`split.py:1980–1987` 和 `generate.effective_verdict` 会读取历史版本及笔号。迁移时把版本否决、样本排除与当前字的几何推断分离。保留按版本审计的事实，禁止按目标字、长笔名序列或其等价拆分触发修复或豁免。`frame_repair.py`、`contact_recut.py`、`bars.py` 等短序列分支也要验证每笔的局部几何作用。
4. 回归至少覆盖更换字符标识、增删无关笔、重跑同一候选、父稿并发变更、同父分叉、兼容码位、断点续跑、缺证据、已知错笔和人工确认稿。按字数及笔数分别报告首次生成、重切、人工取舍、直接重放、独立通过及待复核，避免把多轮同一字累加。
