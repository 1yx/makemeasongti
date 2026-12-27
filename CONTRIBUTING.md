# 贡献指南

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/engine/CONTRIBUTING-en.md)

先跑 README 中的[小例子](https://github.com/1yx/makemeasongti/blob/engine/README.md#demo)和[测试](https://github.com/1yx/makemeasongti/blob/engine/README.md#测试)。修改生成器时保留一对相互对照的输入，说明几何条件何时成立、何时应保持原状。修改验收器时提供独立证据和逐笔回归结果。

## 代码边界

|职责|位置|允许依赖|
|---|---|---|
|读写与通用几何|[`files.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/files.py)、[`batch.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/batch.py)、[`paths.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/paths.py)、[`geometry.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/geometry.py)|文件约定、坐标、采样和通用几何|
|生成和修订|[`prepare.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/prepare.py)、[`infer.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/infer.py)、[`cut/`](https://github.com/1yx/makemeasongti/tree/engine/src/songti/cut)、[`js/`](https://github.com/1yx/makemeasongti/tree/engine/src/songti/js)、[`repair/`](https://github.com/1yx/makemeasongti/tree/engine/src/songti/repair)|原始墨迹、部件结构、同类样本和生成侧测量|
|可编辑作品|[`art.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/art.py)、[`rebuild.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/rebuild.py)|原字和显式笔画方案|
|判定与回归|[`inspect/`](https://github.com/1yx/makemeasongti/tree/engine/src/songti/inspect)、[`regression.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/regression.py)|已保存的字稿、独立对照资料和通用几何。标签在判定完成后用于统计|
|验收统计与比较|[`statistics.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/statistics.py)、[`comparison.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/comparison.py)|落盘的验收记录、字表和对照资料的来源信息。统计不能更改字稿或判定|
|整卷交付|[`volume.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/volume.py)|验收证据、已导出的字稿和文件摘要|

## 生成规则怎样写

- 描述轮廓条件。例如，两个凹角沿同一方向延伸、两条笔身确实贯穿，或移动一小块后相邻笔缘才连续。规则要能解释每一笔为何参与。
- 不按目标汉字、码位、名单、某字第几笔或这些信息的散列决定切分、修订、免检或放行。固定五笔及以上的笔名序列不能作为开关，拆为若干短序列也不行。短序列同样要有局部几何支持。
- 部件和笔序可用于查找样本。按字标识读取原字、排除本字模板、定位来源、索引预期笔序和追踪字稿变更均可。不能把验收结论写回候选。
- 测试要覆盖更换标识、增加无关笔画、没有交叉的负例和重复执行。用合成形状或可公开的最小样本。不要提交生产字库里的原始路径、字体或个人目录。
- 把外部资料适配放在 [`tools/`](https://github.com/1yx/makemeasongti/tree/engine/tools)，把实验日志留在 `build/`。避免导入即切换工作目录、从环境变量隐式读取另一份图谱或混用不同版本的输入。

## 验收规则怎样改

1. 从落盘轮廓和中线描述缺陷。给出能单独核查的证据，如原字缺墨、邻笔误占、内部笔缘突变、中线跨越或跨字体笔序冲突。只换评分函数名、在成稿上重算选优分数或调整选优阈值，都不构成独立判断。
2. 先在同一组人工确认稿、人工驳回稿和已知错笔上分别运行现行规则和拟议规则。显示误拦、误放、给出具体笔号的稿数、实际命中的目标笔号和新增漏检。整字被其他问题拦截不能计为命中目标笔。
3. 新增漏检必须先补充独立检查再复验。证据不全仍保留待复核。不得依据候选来源、分类标签、模板相似度或修订日志豁免。
4. 通过只能属于某次测量的字稿。任何落盘变化、对照资料变化或验收代码更新，都要产生与之匹配的新证据。

## 复测生成改动

修改前后使用相同的目标字和独立证据。先运行[手绘示例](https://github.com/1yx/makemeasongti/blob/engine/README.md#demo)，再补充能复现问题的最小样本。即使总通过数上升，也要报告新增缺稿与退回字。若同时改动验收代码，须用同一版验收器重新测两组字稿后再作比较。

## 本地检查

```sh
uv sync --locked --default-index https://pypi.org/simple
uv run --no-sync python -m unittest discover -s tests
node --test tests/*.test.mjs
uvx ruff check src tests tools examples
uvx ruff format --check src tests tools examples
uv build --wheel
```

Python 使用 [`pyproject.toml`](https://github.com/1yx/makemeasongti/blob/engine/pyproject.toml) 指定的 Ruff 规则。JavaScript、离线示例和 JSON 用 Prettier 排版。命令的常规进度写入标准错误，汇总 JSON 写入标准输出。多进程入口要保留 `if __name__ == "__main__"` 保护。

## 提交前

确认提交清单不包含 `build/`、`.cache/`、`.venv/`、`node_modules/`、生产导出或外部资料。说明测试用的输入范围、工具版本和局限。区分新版推断、修订后的稿件、已有方案重建、独立通过和待复核。一个字重试多次仍只算一字。
