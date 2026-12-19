# GSC 一级笔顺检索对照

在 v2 根目录使用同一份数据和全新的输出目录。脚本只写实验目录。下面两次切分共用冻结的笔型库和轮廓库，排除目标字自身，不做递归晋升。

```sh
export PYTHONPATH=.
.venv/bin/python bench/order_control.py build/banks build/component --component
.venv/bin/python bench/order_control.py build/banks build/order
.venv/bin/python bench/replay_rejected.py build/component
.venv/bin/python bench/order_report.py build/order build/component build/evaluation
.venv/bin/python -m http.server 4413 --bind 127.0.0.1 --directory build/evaluation
```

- 笔顺组将检索键改为连续笔名序列，取消直接部件优先。仍使用 IDS 来定位区域，保留结构角色、五维分类和接缝修整。两组都会使用同一候选数量上限，更大的检索池也会改变抽样结果。
- 部件组先按原子部件与部件内笔号检索。整字未过，或同一迁移段连续三笔重合不足 60% 时，回退笔顺检索。两组都保留引擎内部重试，不进入中线、外部重试或模板晋升。
- 首次检查在基础修整后。两组在笔顺检索失败时均可按量化的骨架走向、结构位置重新选源。每轮重新检查整字，保留重试记录。接缝修复会改变轮廓，复核放行单独记录原拦截原因。执行失败保留在 3500 字分母中。
- 原样回放使用已签名稿的原笔画、原中线和字体墨迹，不重切，不提供迁移源。人工通过稿只纳入模板准入中有人工审核记录的版本，排除历史自动通过稿。人工驳回稿取固定回归集，包含一级表之外的字。
- 每笔交并比按原字坐标计算，不重新缩放和对齐。整字取各笔最小值，低于 95% 只表示需要查看差异。人工稿也可能有旧错误。
- 耗时抽样可为两条命令分别加 `-j 1 --subset 字列表`，各用一个新目录。日志中 seconds 后依次为字、墙钟秒数、进程 CPU 秒数。不含建库和模块启动。

## 固定队列增量复测

原始整表的 results.json 确定 P0、P1、P2，首次更新前的 negative.json 确定 P3。报告目录须已有整表与原始反例回放。保留 before_priority 快照，后续更新继续使用原名单。

```sh
export PYTHONPATH=.
.venv/bin/python bench/order_priority.py build/order_validation build/order_validation/before_wood/results.json build/pri_end_order build/pri_end_component build/raw_end2
```

笔顺组先按笔名序列检索，重试用原子笔画各段端点量化后的轨迹。只用部件标识取轨迹，索引键不包含部件名。位置重试保留上下、左右及分区笔数。最终逐笔审查同类轮廓和接缝，迁移复核要求连续多笔骨架一致，比较原字暴露边缘和投影轮廓，不读取目标字人工稿。

用 `PYTHONPATH=. .venv/bin/python bench/freeze_rejections.py` 从有原始版本签名的回归稿更新整字轮廓记录。笔序和所有笔画轮廓共同决定指纹，沿用原驳回版本且仍在暂停名单时才生效。命中记录只拦截整稿，不计入逐笔几何命中。原样回放时不提供迁移源，因此不能据此推断带迁移复核的误放率。
