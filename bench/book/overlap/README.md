# MMH 与 GSC 交集初跑

把 `gsc_makemeahanzi.txt` 里的 7,917 个目标按基础 `data/catalog.json` 拆成 `core` 和 `extra`。传入的名单应事先确认属于 MMH 与 CSV 的交集。准备阶段只校验字符范围、唯一性、数量和输入版本，不从字形数据重建名单。

在 v2 根目录使用项目的 Python 3.11 环境、Node、pnpm 依赖及 Playwright Chromium。基础模板与图谱应已就绪，MMH 位于 `vendor/makemeahanzi/graphics.txt`。旧四象限测量依赖系统的 Heiti SC。以下命令将 `REPO` 指向含 `app/lib`、文津字体及汉字拆分数据的仓库。

```sh
REPO=../..
WORK=build/overlap
node bench/book/overlap/prepare.mjs --repo "$REPO" --work "$WORK"
.venv/bin/python -m bench.book.overlap.run --work "$WORK" -j 2
```

- 使用空闲的新路径。准备脚本补录扩展字结构和墨迹，现有输入用相对符号链接引用。可传 `--root`、`--chars`、`--vendor`、`--fonts`、`--repertoire`、`--classifier`。路径相对调用目录，未指定时按项目结构推导。小名单在两步都传 `--expected N`。
- 两组共用 `run.py`，可顺序传 `--group core` 和 `--group extra` 分开执行。默认单批 96 字。中断后用同一命令续跑，已完成批次核对签名。工作区限一个运行进程，进程内用 `-j` 控制并发。输入、引擎或批量大小变化后使用新目录。
- 工作区保留 `core.txt`、`extra.txt`、`extended/data/`、两组各自的库、批次、`detail/` 与 `glyphs/`。完整批次内的文件通过相对链接提供给旧消费者。迁移时保留目录关系，或在新环境重新准备。
- `report/summary.json` 的 `done` 表示每字有初跑记录。未切成功的字保留轮廓诊断，生成稿仍需独立检查。完成后可接 `.venv/bin/python reference_rounds.py --source "$WORK" --out build/reference_7917_new -j 2`。

这个入口用当前 `reference_rounds.runtime`、`build_base` 和 `generate.generate(strict=True)` 重建初跑环境。历史引擎和模板版本不同，重建结果可能与旧稿不同。没有加入逐字修订、候选录取或发布逻辑。

## 小样测试

```sh
node --check bench/book/overlap/prepare.mjs
.venv/bin/python -B -m unittest -v bench.book.overlap.test_overlap
```

测试用合成结构和原墨占位数据，替换耗时的建库及生成，调用实际的名单发现、骨架展开、候选读取和版本校验函数。它不衡量真实字形质量或 7,917 字的通过率。
