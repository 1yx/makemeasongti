# GLYPHS — 字形与笔顺数据清单

> 本页记录本仓库字集数量与位置

## 数据位置与口径

| 说明 | 字数 | 位置 |
|---|---:|---|
| GSC 字表 | 8,105 | [gsc_tier](vendor/gsc/)|
| 已有 medians | 6,834 | [makemeahanzi-medians/](vendor/makemeahanzi-medians/) |
| 缺失 medians | 1,271 | [missing.txt](scripts/missing-medians/missing.txt) |
| GSC 非 BMP 字符 | 196 | [non-bmp.txt](scripts/font-validation/non-bmp.txt) |
| 存量 medians 数量与 TSV 笔画数不符 | 18 | [count-mismatches.txt](scripts/data-validation/count-mismatches.txt)，逐字核对见 [count-mismatch-validation](scripts/count-mismatch-validation/README.md) |
| TSV 笔顺核对表 | 8,105 | [汉字笔顺表_通用规范汉字8105.tsv](vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv) |



## 字形结构分布（8,105 个 GSC 字）

下表按 GSC 成员统计；非 GSC 的 model（派生／基础／拼接部件与恒等引用）不在此表。

| 类别 | 数量 | 含义 |
|---|---:|---|
| ⿰ | 5,371 | 左右 |
| ⿱ | 1,774 | 上下 |
| ⿸ | 285 | 左上包围 |
| ⿺ | 175 | 左下包围 |
| ⿵ | 73 | 上三包围 |
| ⿹ | 54 | 右上包围 |
| ⿲ | 31 | 左中右 |
| ⿳ | 30 | 上中下 |
| ⿴ | 31 | 全包围 |
| ⿷ | 14 | 下三包围 |
| ⿶ | 7 | 左三包围 |
| ⿻ | 6 | 重叠 |
| `derived_component` | 172 | 派生部件（无 operator） |
| `basic_component` | 80 | 基础部件（无 operator） |
| `identity` | 2 | 恒等引用（无 operator） |

注：全部 8,993 个 model 中 `operator` 共 12 种、8,439 字（⿰ 5,520、⿱ 2,107，含 122 个 ⿱ 拼接）；`spliced_component` 130 个均为模型层部件，不属于 GSC。

## 人工样本与复用目标

目标是人工修复并验收少量代表字，让模板覆盖大部分组合字。先按「结构、部件位置、部件」分组，每组优先选已验收且轮廓能独立定位的字，再验证同组其他字。不同结构或位置的部件分开统计。

按当前字库，8,105 个 GSC 字中有 **7,851 字带组合结构**，其中 **5,371 字为左右结构**。仅统计左右结构，每次选择能新增最多字的部件组，前 10 组可触达 2,507 字，前 20 组可触达 3,701 字（68.9%），前 50 组可触达 4,940 字（92.0%）。「触达」表示至少一个部件位置有匹配组，实际进度另以**局部模板同步成功数**和**整字验收通过数**衡量。

首次实跑覆盖全部 5,520 个左右结构模型。50 个代表字中有 44 个可提取指定部件；按同侧同部件迁移，3,432 字生成了局部候选，其中 3,431 字在代表字之外。4 组有人工结果可逐笔对照，2 组完全一致、2 组有差异。见[逐字结果](scripts/production/left-right-first-pass.json)。

## 左右结构前 50 个部件组

按新增触达字数选组。每组取 GSC 顺序的第一个字作为人工修复样本。「新增」和「累计」均已去重。 [左右结构审查队列](http://localhost:5174/#/review?operator=%E2%BF%B0) 当前用于抽查这批来源迁出的 20 个新目标字。

| 序号 | 部件位置 | 组内字数 | 新增 | 累计 | 人工修复样本 |
|---:|---|---:|---:|---:|---|
| 1 | 左 · 氵 | 468 | 468 | 468 | 汁 |
| 2 | 左 · 木 | 296 | 296 | 764 | 朽 |
| 3 | 左 · 口 | 294 | 294 | 1058 | 叶 |
| 4 | 左 · 扌 | 281 | 281 | 1339 | 扎 |
| 5 | 左 · 钅 | 267 | 267 | 1606 | 针 |
| 6 | 左 · 亻 | 253 | 253 | 1859 | 亿 |
| 7 | 左 · 王 | 166 | 166 | 2025 | 玖 |
| 8 | 左 · 纟 | 164 | 164 | 2189 | 纠 |
| 9 | 左 · 土 | 161 | 161 | 2350 | 圾 |
| 10 | 左 · 讠 | 157 | 157 | 2507 | 计 |
| 11 | 左 · 忄 | 150 | 150 | 2657 | 忆 |
| 12 | 左 · 月 | 150 | 150 | 2807 | 肌 |
| 13 | 左 · 女 | 144 | 144 | 2951 | 奶 |
| 14 | 左 · 虫 | 139 | 139 | 3090 | 虹 |
| 15 | 左 · 石 | 122 | 122 | 3212 | 矾 |
| 16 | 左 · 火 | 110 | 110 | 3322 | 灯 |
| 17 | 左 · 鱼 | 107 | 107 | 3429 | 鲍 |
| 18 | 左 ·  | 98 | 98 | 3527 | 趴 |
| 19 | 右 · 阝 | 96 | 96 | 3623 | 邓 |
| 20 | 左 · 犭 | 78 | 78 | 3701 | 犯 |
| 21 | 左 · 山 | 78 | 78 | 3779 | 屿 |
| 22 | 右 · 鸟 | 78 | 77 | 3856 | 鸡 |
| 23 | 左 · 日 | 70 | 70 | 3926 | 时 |
| 24 | 左 · 阝 | 66 | 66 | 3992 | 队 |
| 25 | 左 · 马 | 65 | 65 | 4057 | 驮 |
| 26 | 左 · 衤 | 64 | 64 | 4121 | 补 |
| 27 | 左 · 目 | 63 | 63 | 4184 | 盯 |
| 28 | 右 · 刂 | 59 | 57 | 4241 | 刊 |
| 29 | 左 · 禾 | 56 | 55 | 4296 | 利 |
| 30 | 左 · 酉 | 55 | 55 | 4351 | 酌 |
| 31 | 左 ·  | 54 | 54 | 4405 | 轧 |
| 32 | 右 · 页 | 53 | 50 | 4455 | 顶 |
| 33 | 左 · 饣 | 47 | 47 | 4502 | 饥 |
| 34 | 左 · 礻 | 48 | 47 | 4549 | 礼 |
| 35 | 左 · 米 | 35 | 35 | 4584 | 籽 |
| 36 | 左 · 革 | 33 | 33 | 4617 | 勒 |
| 37 | 左 · 贝 | 33 | 32 | 4649 | 则 |
| 38 | 左 · 舟 | 33 | 32 | 4681 | 舰 |
| 39 | 右 · 攵 | 35 | 31 | 4712 | 收 |
| 40 | 左 · 彳 | 29 | 29 | 4741 | 行 |
| 41 | 左 · 冫 | 26 | 26 | 4767 | 冯 |
| 42 | 左 · 巾 | 26 | 26 | 4793 | 帆 |
| 43 | 右 · 力 | 29 | 24 | 4817 | 劝 |
| 44 | 左 · 歹 | 20 | 19 | 4836 | 列 |
| 45 | 左 · 牜 | 20 | 19 | 4855 | 牡 |
| 46 | 左 · 耒 | 18 | 18 | 4873 | 耕 |
| 47 | 右 · 欠 | 27 | 17 | 4890 | 次 |
| 48 | 左 · 齿 | 17 | 17 | 4907 | 龄 |
| 49 | 左 · 骨 | 18 | 17 | 4924 | 髓 |
| 50 | 左 · 田 | 17 | 16 | 4940 | 畔 |



---


 - [data/tmp/constructed-endpoints.md](data/tmp/constructed-endpoints.md) — 分组、层级、仍违反的约定、复看链接
 - [data/tmp/constructed-endpoints.charList.txt](data/tmp/constructed-endpoints.charList.txt) — 79 字字表
 - [data/tmp/constructed-endpoints-420-unknown.charList.txt](data/tmp/constructed-endpoints-420-unknown.charList.txt) — 读不出的 420 个硬字

 - [data/tmp/tier1-radicals.json](data/tmp/tier1-radicals.json) 部首完整分组 — 一级 3500 字按 Unihan 18.0 `kRSUnicode`（康熙 214 部首，多值取第一个）分组，206 个部首按字数降序；由 `node scripts/candidate-inspection/tier1-radicals.mjs` 从入库的 18.0 切片 `scripts/candidate-inspection/inputs/unihan-18.0.0-kRSUnicode.txt` 生成（`--check` 与现成文件比对；撇号即部首的简化形式按字记在每组的 `marks` 里；来源与哈希见 [PROVENANCE.md](PROVENANCE.md)）
 - [data/tmp/tier1-top20-radicals.charList.txt](data/tmp/tier1-top20-radicals.charList.txt) — 前 20 个部首的全部一级字 1876 字，20 行、一行一个部首，第 n 行即排名 n 的部首（手 水 口 木 人 艸 心 糸 言 肉 土 辵 火 金 女 日 虫 貝 宀 竹），行内按字表顺序；可直接作 `@data/tmp/tier1-top20-radicals.charList.txt` 字表参数
 - [data/tmp/tier1-top20-radicals.outstanding.charList.txt](data/tmp/tier1-top20-radicals.outstanding.charList.txt) — 上面 1876 字里未通过（非 accepted）的 544 字，3 行：第 1 行 needs_review 7 字（人工退回）、第 2 行 stale 536 字（candidate_outdated，待重建）、第 3 行 pending 1 字（埋，机器标记 stroke_playback_review、尚无人工判定），行内按字表顺序；快照取自 2026-12-05 07:09 的 auto-status.json（算法 dc5e0456）

 - [data/tmp/tier1-radical-forms.json](data/tmp/tier1-radical-forms.json) 部首按写法分组 — `scripts/candidate-inspection/tier1-radical-forms.mjs`：在上面按部首号分组的基础上，把每个字的部首落到目录里对应的部件写法上（氵／水、扌／手、忄／心、讠／言、纟／糸、刂／刀、⻊／足、犭／犬、饣／食、衤／衣、礻／示、罒／网、火／灬、月（肉部）／月（月部）……），206 个部首号拆成 224 种写法，记每种写法所在位置（⿰0 左、⿱1 底、本字、嵌套）
- [data/tmp/rerun-moon-shell-20261208.charList.txt](data/tmp/rerun-moon-shell-20261208.charList.txt) — 一级字按康熙部首写法分组的 月（肉部写作月 74 + 月部 9）、贝 49、辶 66 共 198 字，三行一行一组；已验收产物按轮廓量刷新中线用（`refresh-accepted-medians.mjs --file`，报告 `data/tmp/refresh-medians-20261208.json`、备份 `data/tmp/refresh-medians-20261208/`，不入库）
 - [data/tmp/tier1-top20-radical-forms.charList.txt](data/tmp/tier1-top20-radical-forms.charList.txt) — 按写法排名的前 20 组，20 行、一行一组：扌187 氵183 口175 木149 艹122 亻121 月(肉)74 讠74 纟73 土66 辶66 忄63 女58 钅58 日52 虫52 心50 贝49 宀48 火43；⺮（42）与 灬（18）因此掉到 20 名外
 - [data/tmp/tier1-top20-radical-forms.outstanding.charList.txt](data/tmp/tier1-top20-radical-forms.outstanding.charList.txt) — 上面 20 组里未验收的字，3 行：第 1 行人工退回、第 2 行过期（待重建）、第 3 行待定；快照取自生成时的 auto-status.json
