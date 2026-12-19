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
- 部件组调用原始切分流程，检索键还包含原子部件与部件内笔号。两组都保留引擎内部重试，不进入中线、外部重试或模板晋升。
- 首次检查在基础修整后。重切后与复核后的差异只来自同一轮廓的二次判定。执行失败保留在 3500 字分母中。
- 原样回放使用已签名稿的原笔画、原中线和字体墨迹，不重切，不提供迁移源。人工通过稿只纳入模板准入中有人工审核记录的版本，排除历史自动通过稿。人工驳回稿取固定回归集，包含一级表之外的字。
- 每笔交并比按原字坐标计算，不重新缩放和对齐。整字取各笔最小值，低于 95% 只表示需要查看差异。人工稿也可能有旧错误。
- 耗时抽样可为两条命令分别加 `-j 1 --subset 字列表`，各用一个新目录。日志中 seconds 后依次为字、墙钟秒数、进程 CPU 秒数。不含建库和模块启动。
