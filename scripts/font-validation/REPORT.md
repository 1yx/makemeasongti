# 字体复验报告

## 已验收横画端部筛查（2026-11-20）

运行 `node scripts/font-validation/check-horizontal-serifs.mjs`，读取当前有效验收结果，共 1,468 字、2,941 笔标为「横」的笔画。其中 61 字有人工确认，包含 98 笔横。

| 轮廓筛查结果 | 全部验收 | 其中人工确认 |
|---|---:|---:|
| 右端有明显抬高特征 | 1,531 | 65 |
| 未检出明显右端抬高 | 1,173 | 30 |
| 中线向右上行，列为提画候选 | 233 | 3 |
| 轮廓过窄，待复核 | 4 | 0 |

以右端三角挑头作为外露衬线的筛查特征，结合横身上缘与厚度检测。机器分类需结合轮廓复核。「半」两横有明显三角挑头；「口」末横、「日」「目」的内横与封口横是平直横条，两端与竖画相接。4 笔待复核记录为「擅」第 10 笔、「烙」第 10 笔、「鄙」第 4、11 笔。

完整逐笔记录见 [horizontal-serifs.json](horizontal-serifs.json)，可筛选的轮廓图见 [horizontal-serifs.html](horizontal-serifs.html)。本次只生成审计报告。

## 字体覆盖复验

日期：2026-11-15。机器结果见 [report.json](report.json)。

- 使用本仓库 GSC 与 medians 输入，已移除外部仓库绝对路径。
- P0 cmap 31,529 项，单文件覆盖 GSC 8,105/8,105，包括全表 196 个非 BMP 字符及缺失 medians 的 1,271 字。因此本项目生成管线只需 P0，P2/P3 保留存档。
- P2/P3 cmap 分别为 61,650 / 13,558 项，与 GSC 交集分别为 207 / 11 字；分片不能简单等同于互斥 Unicode 区段。
- 三文件 unitsPerEm 均为 1000，name 表版本均为 `Version 2.100;addfeatures 5.0.1`，内嵌许可声明为 OFL 1.1 并附官方许可链接。独立许可文件仍需补存档。
- cmap 覆盖只证明存在映射，不证明轮廓正确、G 源合规或笔顺正确。本轮未执行视觉审查与最终许可适用范围判定。

当前运行方式：

```bash
node scripts/font-validation/validate_wenjin.mjs > scripts/font-validation/report.json
```


可选 `--render` 需 Pillow、`/tmp/ukai/usr/share/fonts/truetype/arphic/ukai.ttc` 和 `/tmp/hanamin/HanaMinA.ttf`；生成对比图供人工判断。该模式含文本输出，请勿将其 stdout 当纯 JSON 保存。脚本不再打印未经执行的“全部验证通过”或固定视觉结论。
