# 先验阈值标定

索引 e9861104a3e2（17949 个实例）；样本：cohort 正 27／负 32，人工验收 200，人工退回且候选未变 21；单字耗时 p50 973 毫秒、p95 2103 毫秒。

放行＝整字 pass（每笔通过）；拦下＝负例不是 pass。

## 当前默认阈值

| 样本 | 正例放行 | 负例放行 | 拦下 |
|---|---|---|---|
| 全部 | 168／227（74.0%） | 3／53（84.9%） | 94.3% |

## 网格里拦下 ≥80% 且放行最多的阈值

共 26244 组，可行 24300 组。

`qualityMin=0.8，missingSuspect=0.2，missingHigh=0.25，destMin=0.5，foreignSuspect=0.2，foreignHigh=0.2，medianOffsetSuspect=0.15，medianOffsetHigh=0.18，lengthRatioLow=0.6，lengthRatioHigh=1.6`

| 样本 | 正例放行 | 负例放行 | 拦下 |
|---|---|---|---|
| 全部 | 181／227（79.7%） | 9／53（77.4%） | 83.0% |

## 选定阈值下仍被放行的负例

- 朔（cohort）
- 毓（cohort）
- 繇（cohort）
- 釉（cohort）
- 飘（cohort）
- 宥（rejected）退回原因：未描述
- 帮（rejected）退回原因：耳刀旁 切分桥错误
- 幂（rejected）退回原因：第九笔，捺的左侧弧线不光滑。切分桥应该是 IB 而非 JB
- 锡（rejected）退回原因：未描述

## 选定阈值下未放行的正例（按机制）

- 所（cohort）partial：证据不足：戶
- 棘（cohort）partial：证据不足：束、朿
- 疏（cohort）partial：证据不足：+e091、止、+e437
- 世（accepted）partial：证据不足：廿、世
- 丫（accepted）partial：证据不足：丫
- 五（accepted）partial：证据不足：工、五
- 井（accepted）fail：第 2 笔 横 wrong：中线长达参考的 342%
- 冉（accepted）partial：证据不足：冉
- 凸（accepted）partial：证据不足：凸
- 助（accepted）partial：第 5 笔 横 suspect：中线偏离 16%
- 化（accepted）fail：第 3 笔 平撇 wrong：中线长达参考的 154%
- 匹（accepted）partial：证据不足：匹
- 卉（accepted）fail：第 3 笔 横 wrong：多出 27% 落在第 5 笔；中线长达参考的 330%
- 坡（accepted）fail：第 4 笔 横钩 wrong：中线长达参考的 156%
- 垮（accepted）fail：第 4 笔 横 wrong：多出 22% 落在第 5 笔；中线长达参考的 173%
- 培（accepted）fail：第 1 笔 横 wrong：多出 22% 落在第 2 笔；中线长达参考的 243%
- 央（accepted）partial：证据不足：央、大
- 尸（accepted）partial：证据不足：尸
- 忱（accepted）fail：第 5 笔 横钩 wrong：中线长达参考的 157%
- 惯（accepted）fail：第 4 笔 竖折 wrong：多出 22% 落在第 5 笔；方向相反；第 7 笔 横 wrong：多出 30% 落在第 5 笔；中线长达参考的 440%
- 抛（accepted）partial：证据不足：九
- 拢（accepted）partial：第 4 笔 横 suspect：多出 18% 落在第 5 笔；中线长达参考的 159%
- 挠（accepted）fail：第 4 笔 横 wrong：多出 13% 落在第 5 笔；中线长达参考的 194%
- 斶（accepted）fail：第 13 笔 横折 wrong：多出 18% 落在第 14 笔；中线长达参考的 251%
- 本（accepted）partial：证据不足：本
- 洒（accepted）partial：第 6 笔 横折 suspect：中线长达参考的 145%
- 派（accepted）partial：证据不足：+e024、+e07e
- 淏（accepted）fail：第 8 笔 横 wrong：中线长达参考的 157%
- 演（accepted）partial：第 11 笔 竖 suspect：中线偏离 16%
- 牛（accepted）partial：证据不足：牛、+e002
- 玩（accepted）fail：第 2 笔 横 wrong：多出 23% 落在第 3 笔；中线长达参考的 222%
- 畅（accepted）fail：第 1 笔 竖 wrong：方向相反
- 缺（accepted）fail：第 7 笔 横折 wrong：中线长达参考的 231%；第 8 笔 横 wrong：中线长达参考的 161%
- 艴（accepted）fail：第 1 笔 横折 wrong：多出 22% 落在第 2 笔；中线长达参考的 142%；第 2 笔 横 wrong：中线只有参考的 57%
- 蜀（accepted）fail：第 1 笔 竖 wrong：多出 28% 落在第 2 笔；中线长达参考的 1326%；第 8 笔 竖 wrong：中线只有参考的 45%；第 9 笔 横折 wrong：多出 13% 落在第 8 笔；中线长达参考的 149%；第 10 笔 横 wrong：多出 22% 落在第 8 笔；中线长达参考的 216%
- 蠲（accepted）partial：第 17 笔 横折钩 suspect：缺段 18%–40%；中线只有参考的 62%
- 豁（accepted）fail：第 4 笔 横 wrong：中线只有参考的 42%；第 5 笔 横 wrong：多出 30% 落在第 7 笔；中线长达参考的 193%；第 6 笔 横 wrong：中线只有参考的 45%；第 7 笔 竖 wrong：多出 24% 落在第 4 笔；中线只有参考的 30%
- 跌（accepted）fail：第 9 笔 横 wrong：多出 12% 落在第 8 笔；中线长达参考的 176%
- 跨（accepted）fail：第 8 笔 横 wrong：多出 19% 落在第 9 笔；中线长达参考的 171%
- 躬（accepted）fail：第 8 笔 横折 suspect：缺段 3%–53%；中线只有参考的 68%；第 9 笔 横 wrong：多出 34% 落在第 8 笔；中线长达参考的 210%
- 野（accepted）partial：第 7 笔 横 suspect：中线偏离 15%
- 销（accepted）fail：第 10 笔 横折钩 wrong：缺段 85%–100%；中线长达参考的 156%
- 隼（accepted）fail：第 9 笔 横 wrong：中线长达参考的 229%；第 10 笔 竖 wrong：缺段 0%–43%；中线只有参考的 48%
- 静（accepted）fail：第 11 笔 横折 wrong：中线长达参考的 168%；第 12 笔 横 wrong：中线长达参考的 498%；第 13 笔 横 wrong：中线长达参考的 211%
- 馈（accepted）fail：第 4 笔 竖 wrong：中线只有参考的 52%；第 5 笔 横折 wrong：多出 11% 落在第 4 笔；中线长达参考的 154%；第 6 笔 横 wrong：多出 26% 落在第 4 笔；中线长达参考的 215%
- 鲨（accepted）fail：第 10 笔 竖 wrong：多出 46% 落在第 11 笔；中线长达参考的 1315%

## 选定阈值下的负例明细

- 懿（cohort）fail：第 2 笔 竖 wrong：中线长达参考的 195%；第 5 笔 横钩 wrong：缺段 15%–48%；中线只有参考的 21%；第 8 笔 横折 wrong：中线偏离 20%；第 9 笔 横 wrong：中线只有参考的 1%；第 11 笔 撇 wrong：方向相反
- 毫（cohort）fail：第 3 笔 竖 wrong：中线只有参考的 8%；第 9 笔 横 wrong：中线只有参考的 40%；第 10 笔 横 wrong：中线只有参考的 43%
- 牍（cohort）fail：第 5 笔 横 wrong：中线只有参考的 48%；第 6 笔 竖 wrong：中线偏离 27%
- 瓶（cohort）fail：第 4 笔 横 wrong：中线只有参考的 23%
- 甄（cohort）fail：第 2 笔 竖 wrong：中线长达参考的 229%；第 3 笔 横折 wrong：中线只有参考的 45%；第 7 笔 横 wrong：中线只有参考的 43%；第 8 笔 竖 wrong：多出 14% 落在第 7 笔；中线偏离 24%
- 畅（cohort）fail：第 1 笔 竖 wrong：方向相反；第 3 笔 横 wrong：中线只有参考的 31%；第 4 笔 横 wrong：中线只有参考的 31%
- 疆（cohort）fail：第 2 笔 横 wrong：中线只有参考的 58%；第 4 笔 横 wrong：中线只有参考的 40%
- 疑（cohort）fail：第 5 笔 横 wrong：中线只有参考的 42%
- 皱（cohort）fail：第 2 笔 横撇 suspect：中线长达参考的 157%；第 3 笔 横折 wrong：中线只有参考的 60%；第 6 笔 横钩 suspect：中线只有参考的 64%；第 8 笔 竖 wrong：多出 11% 落在第 7 笔；方向相反
- 皲（cohort）fail：第 1 笔 点 wrong：多出 13% 落在第 2 笔；中线长达参考的 327%；第 2 笔 横钩 wrong：缺段 0%–48%；中线只有参考的 29%；第 3 笔 横 wrong：中线只有参考的 57%；第 5 笔 竖 wrong：中线偏离 28%；第 6 笔 横 wrong：多出 34% 落在第 5 笔；中线长达参考的 146%；第 7 笔 横钩 wrong：中线只有参考的 32%；第 9 笔 竖 wrong：中线偏离 21%；第 11 笔 捺 wrong：中线长达参考的 169%
- 罅（cohort）fail：第 5 笔 竖折 suspect：缺段 70%–85%；中线只有参考的 65%；第 6 笔 竖 wrong：中线长达参考的 159%
- 耀（cohort）fail：第 11 笔 平点 wrong：多出 12% 落在第 10 笔；中线长达参考的 213%；第 12 笔 提 wrong：中线只有参考的 63%；第 13 笔 撇 wrong：多出 14% 落在第 14 笔；中线长达参考的 253%；第 14 笔 竖 wrong：多出 22% 落在第 18 笔；中线只有参考的 29%；第 15 笔 点 wrong：中线长达参考的 186%；第 16 笔 横 wrong：中线只有参考的 27%；第 17 笔 横 wrong：缺段 0%–30%，落在第 13 笔；中线只有参考的 49%；第 18 笔 横 wrong：缺段 0%–25%，落在第 19 笔；中线只有参考的 56%
- 舐（cohort）fail：第 2 笔 横 wrong：中线只有参考的 47%；第 4 笔 竖 wrong：中线长达参考的 171%；第 9 笔 横 wrong：中线只有参考的 38%
- 舔（cohort）fail：第 2 笔 横 wrong：中线只有参考的 43%；第 4 笔 竖 wrong：中线长达参考的 157%；第 8 笔 横 wrong：中线只有参考的 28%；第 10 笔 捺 wrong：中线长达参考的 170%
- 舛（cohort）fail：第 4 笔 横 wrong：中线只有参考的 52%
- 艳（cohort）fail：第 3 笔 横 wrong：中线只有参考的 39%；第 5 笔 撇 wrong：多出 30% 落在第 6 笔；中线只有参考的 38%；第 6 笔 横撇 wrong：中线只有参考的 65%；第 7 笔 横折 wrong：中线只有参考的 44%；第 10 笔 竖弯钩 suspect：中线偏离 16%
- 虓（cohort）fail：第 5 笔 横钩 wrong：中线只有参考的 31%；第 6 笔 撇 suspect：中线长达参考的 154%；第 7 笔 横 wrong：中线只有参考的 49%；第 9 笔 撇 wrong：中线长达参考的 149%
- 衄（cohort）fail：第 9 笔 横 wrong：中线只有参考的 43%
- 豌（cohort）fail：第 2 笔 竖 wrong：中线长达参考的 173%；第 3 笔 横折 wrong：中线只有参考的 56%
- 豫（cohort）fail：第 2 笔 点 wrong：中线只有参考的 65%；第 5 笔 撇 wrong：中线只有参考的 55%；第 6 笔 横撇 wrong：中线只有参考的 37%；第 7 笔 竖 wrong：中线长达参考的 333%；第 8 笔 横折 wrong：中线只有参考的 34%；第 9 笔 横 wrong：中线只有参考的 24%；第 14 笔 平撇 wrong：中线长达参考的 189%
- 赣（cohort）fail：第 13 笔 横撇 wrong：中线只有参考的 31%；第 15 笔 横 wrong：缺段 0%–23%；中线偏离 19%；第 16 笔 竖 wrong：中线偏离 37%
- 赪（cohort）fail：第 1 笔 横 wrong：中线只有参考的 48%；第 2 笔 竖 wrong：中线偏离 29%；第 8 笔 竖 wrong：中线只有参考的 42%；第 9 笔 横 wrong：中线长达参考的 272%
- 辉（cohort）fail：第 11 笔 横 wrong：中线只有参考的 46%；第 12 笔 竖 wrong：中线偏离 20%
- 辟（cohort）fail：第 5 笔 横折 wrong：中线只有参考的 5%；第 6 笔 横 wrong：中线长达参考的 209%；第 12 笔 横 wrong：中线只有参考的 47%；第 13 笔 竖 suspect：中线偏离 15%
- 飙（cohort）fail：第 1 笔 横 wrong：中线只有参考的 52%；第 5 笔 横 wrong：中线只有参考的 39%；第 7 笔 捺 wrong：中线只有参考的 41%；第 8 笔 点 wrong：中线只有参考的 50%；第 9 笔 横 wrong：中线只有参考的 38%；第 11 笔 捺 wrong：中线只有参考的 41%
- 鼽（cohort）fail：第 2 笔 竖 wrong：中线长达参考的 196%；第 3 笔 横折 wrong：中线只有参考的 49%；第 7 笔 竖 wrong：多出 49% 落在第 9 笔；中线只有参考的 44%；第 8 笔 横折 wrong：多出 24% 落在第 7 笔；中线偏离 23%；第 9 笔 横 wrong：中线只有参考的 41%
- 鼾（cohort）fail：第 7 笔 竖 wrong：多出 55% 落在第 9 笔；中线只有参考的 43%；第 8 笔 横折 suspect：多出 18% 落在第 7 笔；中线长达参考的 150%；第 9 笔 横 wrong：中线只有参考的 39%
- 𫗴（rejected）fail：第 6 笔 竖 wrong：中线偏离 27%；第 7 笔 横折 wrong：多出 31% 落在第 6 笔；中线偏离 25%；第 8 笔 竖 wrong：中线偏离 19%；第 9 笔 横折 wrong：中线偏离 19%；第 10 笔 横 wrong：多出 20% 落在第 9 笔；中线偏离 14%；第 12 笔 竖 wrong：中线偏离 33%；第 13 笔 横折 wrong：缺段 18%–57%；中线只有参考的 2%；第 14 笔 横 wrong：多出 31% 落在第 12 笔；中线长达参考的 251%；第 15 笔 横 wrong：多出 20% 落在第 13 笔；中线长达参考的 190%
- 坤（rejected）fail：第 4 笔 竖 wrong：方向相反
- 垈（rejected）fail：第 3 笔 横 wrong：中线只有参考的 51%
- 室（rejected）partial：第 5 笔 撇折 suspect：中线只有参考的 62%
- 橼（rejected）fail：第 1 笔 横 wrong：中线只有参考的 58%；第 2 笔 竖 wrong：中线只有参考的 69%；第 8 笔 竖折 wrong：中线只有参考的 57%；第 9 笔 横折 wrong：中线偏离 22%
- 浑（rejected）fail：第 8 笔 横 wrong：中线只有参考的 45%；第 9 笔 竖 wrong：多出 11% 落在第 8 笔；中线偏离 25%
- 直（rejected）fail：第 3 笔 竖 wrong：多出 23% 落在第 4 笔；中线长达参考的 168%；第 4 笔 横折 wrong：中线偏离 24%；第 8 笔 横 wrong：缺段 30%–45%；中线只有参考的 64%
- 砼（rejected）partial：第 6 笔 撇 suspect：中线长达参考的 153%
- 绗（rejected）fail：第 5 笔 平撇 wrong：中线只有参考的 4%
- 芯（rejected）fail：第 1 笔 横 wrong：缺段 23%–38%，落在第 2 笔；多出 43% 落在第 2 笔；中线只有参考的 38%；第 2 笔 竖 wrong：多出 50% 落在第 1 笔；中线长达参考的 275%
- 茯（rejected）fail：第 1 笔 横 wrong：多出 31% 落在第 3 笔；中线长达参考的 392%；第 2 笔 竖 wrong：缺段 55%–100%，落在第 1 笔；中线只有参考的 63%；第 3 笔 竖 wrong：缺段 73%–100%，落在第 1 笔；中线只有参考的 61%
- 荏（rejected）fail：第 1 笔 横 wrong：多出 31% 落在第 3 笔；中线长达参考的 392%；第 2 笔 竖 wrong：缺段 55%–100%，落在第 1 笔；中线只有参考的 63%；第 3 笔 竖 wrong：缺段 73%–100%，落在第 1 笔；中线只有参考的 61%
- 荫（rejected）fail：第 2 笔 竖 wrong：多出 73% 落在第 3 笔；第 3 笔 竖 wrong：多出 73% 落在第 2 笔
- 藦（rejected）partial：证据不足：
- 袅（rejected）fail：第 4 笔 竖折折钩 wrong：多出 21% 落在第 2 笔；中线偏离 16%
- 霖（rejected）fail：第 9 笔 横 wrong：中线只有参考的 44%；第 11 笔 撇 wrong：多出 14% 落在第 9 笔；中线长达参考的 174%；第 13 笔 横 wrong：中线只有参考的 36%；第 16 笔 捺 suspect：中线偏离 18%
- 馌（rejected）fail：第 7 笔 撇折 wrong：缺段 65%–80%；中线只有参考的 52%；第 9 笔 竖 wrong：中线只有参考的 33%；第 10 笔 横折 wrong：中线长达参考的 174%；第 11 笔 竖 wrong：多出 28% 落在第 9 笔；中线长达参考的 342%；第 12 笔 竖 wrong：多出 29% 落在第 9 笔
