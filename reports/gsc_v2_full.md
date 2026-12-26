# 文津宋体 v2 全表交付

2026-12-27 冻结版 `final-02` 收录 **11,062 字、133,685 笔**，按原始 `gsc_db.csv` 顺序输出。全部通过当前独立验收，待核 0 字。验收结论对应这一版的逐字文件。新字体、新输入或重切稿需要重新测量。

[归档](../releases/gsc-v2.zip) · [逐项统计](gsc_v2_full.json) · [生产链](production_map.md) · [外部资料与校验](reference_sources.md) · [笔缘补查](review_supplement.md) · [站点 85 个部首](gsc_tier1_top50.md)

## 取用成稿

`build/book_11062/editions/final-02/` 有完整本地版。Git 中的归档只保留一份整卷及校验记录。以下命令仅需 Python 3.11 标准库，运行位置为 v2 根目录。目标必须是新目录。

```sh
python3 -m bench.book.archive restore releases/gsc-v2.zip build/recovered
python3 -m bench.book.archive check build/recovered
python3 -m http.server 4419 --bind 127.0.0.1 --directory build/recovered
```

浏览器打开 [本机查阅页](http://127.0.0.1:4419/#蛯)。支持汉字、Unicode 码位、逐笔拆分、方向和 100 × 100 像素预览。此命令校验文件、还原单字和打开页面。独立重测另需来源库。

|文件|内容|
|---|---|
|`graphics.txt`|UTF-8 JSON Lines。一行一个对象，字段为 `char`、`strokes`、`medians`。同一索引的一对轮廓与中线代表同一笔，顺序即笔顺。SVG 采用偶奇填充，1024 em，屏幕坐标为 (x, 900 − y) 再缩放。|
|`glyphs/<hex>.json`|按原始码位小写十六进制命名，还原时按 SHA-256 恢复原始换行。保留兼容字，避免文件系统规范化导致重名。|
|`index.json`、`characters.txt`|原始顺序、每字笔顺码、来源、笔数、稿件指纹和验收分项指纹。|
|`evidence.jsonl`、`evaluation.json`、`summary.json`|逐字独立证据、对照组回归和总表。原字体、第三方笔顺库、系统字体及批次缓存另存。|
|`index.html`、`catalogue.json`|静态查阅页与简表。单字按需加载。|

归档 SHA-256 为 `4d123ff578a00a54ab137f3709862166c01d1425af04b406a82834b196231020`。从空目录还原后，11,071 个文件与原版逐字节一致。整卷 SHA-256 为 `48fcfb9350e3baa5f8a2d53a937b17b62254cd5a3383aac58d03b81f41144507`。

## 本次结果

|字表|字数|通过|未决|
|---|---:|---:|---:|
|GSC 一级|3,500|3,500|0|
|GSC 二级|3,000|3,000|0|
|GSC 三级|1,605|1,605|0|
|通用规范表外|2,957|2,957|0|

- 规范表内依据 GF 0023 逐笔表和原版印刷层。表外采用作者笔顺表，并交叉核对附录、部件或外部笔画资料。11 个 CSV 计数字段与所用笔顺码长度不同，原始计数与采用值见 JSON 报告的 `summary.conflicts`，顺序为原数、采用数。保留原表。
- 初次跨字体对照中 Make Me a Hanzi 覆盖 7,917 字，AnimCJK 再覆盖 661 字。2,484 字另补逐笔依据。出现异序或方向分歧时同时保存外部比对记录，最终轨迹来源分布见 `summary.traces`。
- 全库通用候选和逐批修订汇合后，每个字都重新进独立验收。修订过程可用候选检查、人工取舍和几何搜索。审核记录只绑定指定父稿。相关记录、五维选优、候选名次均不进入独立验收。
- 用户确认的「蛯」保持通过，旧版第 10 笔被检出。60 份历史驳回稿全部被拦，59 份给出具体笔号，命中 88/88 个目标笔号。旧流程对同批为 87/88。按历史人工标签统计，322 份确认稿中 319 份通过，误拦 3 份。旧「派、湾」第 3 笔中线自交，旧「锡」第 3、4 笔与印刷位置及外部次序冲突。保留旧标签和判据，三个字本次版本均通过。
- 全量空缓存复算比对 6 类共 66,372 份记录，摘要一致。100 px 直接渲染与 4 倍渲染降采样均未检出达到门槛的缺墨或溢墨。浏览器按网格像素的透明度差绝对值至少 160/255 记录异常。亚像素抗锯齿差异可能存在。
- 补查发现整字相同时仍可能有邻笔误借。独立的横下窄片检查对 13 个原目标笔号全部检出，本版残留为零。最后 5 字在原墨内部的 11 处异常转折都已消除。对完整导出再跑收点与邻笔肩部检查，补修「駵、駹」第 10 笔后，11,062 字均无同类残留。收点与肩部检查只用于找修订候选。
- 补充几何统计中有 7 笔存在微小笔缘接触或越界，全部在 0.20 像素距离和 1 像素累计长度以内。离散化轮廓的整字合成面积差上限为 0.097 平方像素。未把这些亚像素细节扩成修字任务。

## 核对与复验

下列命令在具备 [输入资料](reference_sources.md) 及 [本地生产目录](production_map.md) 时运行。全量重验会重新生成浏览器和几何证据，`--progress` 向本机进度页报告状态。使用新的目标目录。只恢复归档即可取用成稿。

```sh
PY=.venv/bin/python
BOOK=build/book_11062
export PYTHONPATH=. OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
$PY -m bench.book.reconcile "$BOOK" final-02
$PY -m bench.book.recheck "$BOOK" final-02 "$BOOK/validation/replica" --progress -j 3
$PY -m bench.book.review_frozen "$BOOK" final-02 "$BOOK/validation/joins.json"
$PY -m bench.book.edge_inventory "$BOOK" final-02 "$BOOK/validation/edges.json"
$PY -m bench.book.live "$BOOK" --port 4418 --edition final-02
```

`reconcile` 核对原始表顺序、文件签名、各项证据和当前版本。重验进程只接触冻结成稿、原字墨迹、规范来源与外部对照，不读取切分作业的判断。待查版本不能通过 `bench.book.edition --require-pass`。本次运行 475 项 Python 主测试、56 项补充几何等测试、6 项交集入口测试及 71 项 Node 测试，均通过。

## 站点范围

主站按一级字每部至少 8 字同步 85 个部首、3,079 字、30,263 笔。原有的其他字稿保持不变，主站现有 4,608 字。主站导出指纹核对和发布校验均通过。

冻结时主站清单测试通过 13/14 项。后续核对确认，原有「表、衰、裹、褒」和本批新增的「恭」都能确定所属部首，但部件定位未能给出可靠的高亮笔号。主站保留这类字的部首信息，单字页不高亮部件。

主工作树已按部首、字和定位状态复核全部 23 个无高亮字。运行 `node --test app/test/site-manifest.test.mjs` 通过 14/14 项，`node scripts/build/export-site-manifest.mjs --check` 确认清单与发布文件一致。写法条目 `2`、`3`、`6`、`23`、`45`、`197-0` 在主站仍无已验收的样本字。站点清单和主站测试位于主工作树，未打入整卷归档。
