# 字体选型记录 — WenJin 文津宋体定案

> 2026-11-15 定案。此前评估过 Apple Kaiti、Arphic UKai、全宋体（FSung）、HanaMin、思源宋体，均被三约束中的至少一项淘汰。

## 三约束（不可妥协）

| # | 约束 | 原因 |
|---|---|---|
| 1 | **全覆盖**（GSC 8,105 字；本地字表含 196 个非 BMP 字符） | 产出数据集必须覆盖《通用规范汉字表》全部 8,105 字，缺一字即不完整 |
| 2 | **G 源字形**（中国大陆规范字形） | HanaMin 等 J 源字体在 直骨令者真具温黑写角着边红 等字上渲染日文字形——同码位不同形，笔画数都可能不同（直 J 源多一折）。面向中国官方规范的数据集不能装日文字形 |
| 3 | **许可干净**（可商用、可再分发、允许派生） | 产物拟公开并允许商业使用，最终许可尚未定案；NC（非商用）或授权链不透明的来源会污染整个数据集的许可纯净度 |

## 候选淘汰记录

| 字体 | 覆盖 | G 源 | 许可 | 判决 |
|---|---|---|---|---|
| Apple Kaiti（macOS 系统） | 1,079/1,271 | ✅ | ❌ Apple 专有，不可再分发 | 淘汰（覆盖也差 192 字） |
| Arphic UKai CN | 978/1,271 | ✅ | ✅ GPL+FE | 淘汰（覆盖差 293 字，含全部扩展区） |
| 全宋体 FSung | ✅ 全覆盖 | ✅ | ❌ 作者声明"请勿作任何形式的商业营利"；上游字形来源混杂（中华字海 + 异体字字典），授权链不透明 | 淘汰 |
| HanaMin 花园明朝 | ✅ 全覆盖 | ❌ **J 源**——敏感字部件级差异（骨口朝右、直多折、令旧印刷形、辶糸日形） | ✅ IPA Font License | 淘汰（G 源不满足，一票否决） |
| 思源宋体 CN（Source Han Serif） | ❌ ~28k 字，不含 Ext B | ✅ | ✅ OFL | 淘汰（覆盖不满足） |
| **文津宋体 WenJin Mincho** | ✅ **1,271/1,271**（历史记录另有 192 个无楷字样本，不等同于扩展区总数） | ✅ **13/13 敏感字 G 源**（目验+复核） | ✅ **SIL OFL 1.1** | **定案** |

## 文津宋体档案

- 项目：https://github.com/takushun-wu/WenJinMincho（SuperHan 的继任者）
- 版本：v2.100（2026-10-01 发布）
- 构成：思源宋体底盘 + GlyphWiki 数据 + 修改版 Kage 引擎；README 明言"字形主要以中国大陆地区字形标准呈现"
- 字面：TTF P0（cmap 31,529 项，包含全部 GSC 及其非 BMP 字符）/ P2（Ext B 61,650）/ P3（Ext C+ 13,558）
- 许可：SIL OFL 1.1——任何用途（含商业）免费使用、复制、修改、分发；衍生需保持 OFL 并改名。普通图形作品不要求沿用 OFL；本项目批量轮廓数据库的适用边界仍需确认，不能认定零约束

## 验证结果摘要

| 验证 | 方法 | 结果 |
|---|---|---|
| ① 覆盖 | fontTools cmap 逐字查（`validate_wenjin.py`） | 本轮 P0 单文件 GSC 8,105/8,105；缺失 medians 字 1,271/1,271；非 BMP 196/196 |
| ② J/G 字形 | PIL 渲染 13 个敏感字三行对比图（文津/UKai-G源/HanaMin-J源），用户目验 + 视觉复核 | 文津行 **13/13 符合 G 源** |
| ③ 来源许可 | GitHub 官方 release 下载 + README OFL 条款审读 | 上游采用 OFL 1.1；本地三文件 name 表均为 Version 2.100；下载来源完整性及最终数据许可仍需核验 |

13 个敏感字通过仅代表该样本，不代表全部 GSC 字形符合规范。覆盖和 cmap 数量已在本轮独立复验；13 字目验仍为历史记录，本轮未重新进行视觉审查。

复跑验证：

```bash
uv run --with fonttools python3 scripts/font-validation/validate_wenjin.py            # 覆盖
uv run --with fonttools --with pillow python3 scripts/font-validation/validate_wenjin.py --render  # 含对比图
```

注：脚本已改用本仓库 vendor 输入，不再依赖外部仓库。`--render` 实际读取 `/tmp/ukai/usr/share/fonts/truetype/arphic/ukai.ttc` 与 `/tmp/hanamin/HanaMinA.ttf`。缺少对照字体或未执行人工目验时不能宣称三道验证全过。复验报告见本目录 `REPORT.md`。
