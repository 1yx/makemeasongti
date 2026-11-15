# 字体复验报告

日期：2026-11-15。机器结果见 [report.json](report.json)。

- 使用本仓库 GSC 与 medians 输入，已移除外部仓库绝对路径。
- P0 cmap 31,529 项，单文件覆盖 GSC 8,105/8,105，包括全表 196 个非 BMP 字符及缺失 medians 的 1,271 字。因此本项目生成管线只需 P0，P2/P3 保留存档。
- P2/P3 cmap 分别为 61,650 / 13,558 项，与 GSC 交集分别为 207 / 11 字；分片不能简单等同于互斥 Unicode 区段。
- 三文件 unitsPerEm 均为 1000，name 表版本均为 `Version 2.100;addfeatures 5.0.1`，内嵌许可声明为 OFL 1.1 并附官方许可链接。独立许可文件仍需补存档。
- cmap 覆盖只证明存在映射，不证明轮廓正确、G 源合规或笔顺正确。本轮未执行视觉审查与最终许可适用范围判定。

通用运行方式（需 fontTools）：

```bash
uv run --with fonttools python3 scripts/font-validation/validate_wenjin.py > scripts/font-validation/report.json
```

本机复验复用了已有 fontTools，未下载依赖：

```bash
PYTHONPATH=/opt/homebrew/lib/python3.9/site-packages python3 scripts/font-validation/validate_wenjin.py
```

可选 `--render` 需 Pillow、`/tmp/ukai/usr/share/fonts/truetype/arphic/ukai.ttc` 和 `/tmp/hanamin/HanaMinA.ttf`；生成对比图供人工判断。该模式含文本输出，请勿将其 stdout 当纯 JSON 保存。脚本不再打印未经执行的“全部验证通过”或固定视觉结论。
