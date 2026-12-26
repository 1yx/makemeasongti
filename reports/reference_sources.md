# v2 外部字形、笔顺与参考样本清单

快照为 2026-12-27，范围是 11,062 字书表的输入、跨字体对照、印刷规范、外部逐笔参考。这里记录本地可核实的来源和随附声明，不对发布权作判断。

[机器清单](reference_sources.json)按文件列出字节数、完整 SHA-256、所用路径、已核实的同内容副本和可追溯的 URL。[离线校验器](reference_sources.py)只用 Python 标准库，默认只读。外部文件和逐笔参考未嵌入清单。可变网址以本地摘要为准，来源页不保证仍能取得同一版本。

## 路径和版本核对

以下命令都以 v2 工作树为起点。`ROOT` 指含有 `app/lib` 和 `vendor` 的主仓库。`SYSTEM_FONTS` 是系统字体目录。校验器支持 `--root`、`--gsc`、`--book`、`--system-fonts` 改路径。部分原有脚本固定读取 `../../vendor` 和 `build/book_11062`，重建时需保留这层相对布局。

```sh
V2="$PWD"
ROOT="$(cd ../.. && pwd)"
GSC="$ROOT/../gsc_db.csv"
BOOK="$V2/build/book_11062"
PY="$V2/.venv/bin/python"
export PYTHONPATH="$V2:$V2/bench/book"
export PYTHONDONTWRITEBYTECODE=1
python3 -B reports/reference_sources.py --only csv tsv wenjin structure classifier standards
python3 -B reports/reference_sources.py
python3 -B reports/reference_sources.py --copies
```

本机核对共 206 项，另有 25 个同内容路径。`--copies` 也查备份和软链接指向的文件。全表检查含辅助资料、许可、系统字体及本地标注。仅重跑部分任务可用 `--only` 指定下表组名，未提供的其他组不会被核实。

## 需要独立归档的输入

### 目标与结构

|组|输入、来源、版本|用途与声明位置|
|---|---|---|
|`csv`|`GSC/gsc_db.csv`，由 [marpalo/gsc_db.csv](https://github.com/marpalo/gsc_db.csv/tree/0fffe21c0c3271ca3e711b02867c0e373d94d9c9) 提供|`prepare.inventory` 读取 `character`、`stroke_count`。`GSC/NOTICE.md` 区分项目 CC BY 4.0、CC-CEDICT 衍生内容、hanziDB、Unihan、分级表及笔顺转录。对应文件有 `GSC/LICENSE`、`GSC/licenses/hanziDB-MIT.txt`、`GSC/data/unihan/LICENSE`、`GSC/data/gsc/LICENSE`。|
|`tsv`|`ROOT/vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv` 与 [同一 CSV 仓库快照](https://github.com/marpalo/gsc_db.csv/tree/0fffe21c0c3271ca3e711b02867c0e373d94d9c9/data/stroke-order) 内容相同，来源记录指向 [iShareOne 转录](https://www.52pojie.cn/thread-2123813-1-1.html)|核对 CSV 前 8,105 字顺序、总表序号、笔数、五类码。`GSC/data/stroke-order/README.md` 说明转录未附单独开放许可。逐笔位置另读 GF 原页。|
|`wenjin`|`ROOT/vendor/wenjin/ttf/WenJinMinchoP{0,2,3}-Regular.ttf`，[WenJinMincho](https://github.com/takushun-wu/WenJinMincho) 2.100|`ROOT/app/lib/font-extract.mjs` 及 `bench/book/expand.mjs` 读取原墨。`ROOT/docs/licenses/wenjin-OFL-1.1.md`、字体 name 13/14。`ROOT/PROVENANCE.md` 未记录与三个文件逐一对应的发布下载地址。|
|`structure`|`ROOT/vendor/hanzi-chai-repertoire/repertoire.json.deflate`，[chaifen.app 0.4.0](https://chaifen.app/data/0.4.0/repertoire.json.deflate)|`ROOT/app/lib/repertoire.mjs` 读取结构、部件和笔序穿插。`ROOT/PROVENANCE.md` 记载数据条款尚待单独核实。|
|`classifier`|`ROOT/vendor/hanzi-chai/packages/hanzi-chai/src/classifier.ts`，[本地远端对应的固定提交](https://github.com/hanzi-chai/hanzi-chai/blob/f5a8c42fe93adc218014d22499f18d62449d5fc2/packages/hanzi-chai/src/classifier.ts)|`expand.mjs` 解析默认分类器，并核对结构库与分类器两个摘要。`ROOT/vendor/hanzi-chai/package.json` 标明 GPL-3.0-only，原文见同仓库 `LICENSE`。|

### 跨字体原始材料

|组|输入、来源、版本|用途与声明位置|
|---|---|---|
|`mmh`|`V2/vendor/makemeahanzi/graphics.txt`，[Make Me a Hanzi](https://github.com/skishore/makemeahanzi) 9,574 行，SHA-256 为 `a28c478b5178e98f67f510b2d52fde08a69dc664654ef43498253b9b764d46ee`|`BOOK/vendor` 链到 `V2/vendor`。`graphics.txt` 的 Arphic Public License 见同目录 `makemeahanzi-COPYING.txt` 和 `ARPHICPL.TXT`。本流程不读取 `dictionary.txt`。|
|`anim`|`BOOK/external/graphics{ZhHans,ZhHant,Ja,Ko}.txt`，与 `ROOT/vendor/animCJK` 的 [固定提交](https://github.com/parsimonhi/animCJK/tree/5bcfadee2ecdea8f87bea22fef6985017b116191) 一致，分别为 8,556、2,185、7,368、576 行|`ROOT/vendor/animCJK/licenses/COPYING.txt` 将 graphics 归到 Arphic Public License，见 `licenses/APL/english/ARPHICPL.TXT`。来源说明列有 MMH，两个样本库存在同源数据。|
|`lxgw`|`BOOK/external/kai/regular.ttf` 实际指向本机 `LXGWWenKai-Regular.ttf`，[LXGW WenKai](https://github.com/lxgw/LxgwWenKai) name 5 为 1.530，2026-10-18|`screen.mjs` 读楷体整字路径。name 13/14 给出 [SIL OFL 1.1](https://openfontlicense.org/)，未在该目录见随附许可副本。|
|`heiti`|macOS 27.0.1 (26A434)，`SYSTEM_FONTS/STHeiti Light.ttc`、`STHeiti Medium.ttc` 含 Heiti SC 字族|浏览器使用 CSS `500 128px Heiti SC`，检查样字所用字族。清单记录系统文件指纹，未确认所有码位最终选用的字体和回退顺序。目录中未见单独许可。|

`bulk_quad.py` 优先 MMH，读取 `V2/data/kai-patches.json`。无 MMH 时按上表地区顺序优先取笔数相符的记录。跨地区参考可能存在字形、笔数或笔序差别。静态字体提供整字轮廓，不能单独给出写字方向。

### 规范、部件和逐帧资料

|组|输入、来源、版本|用途与声明位置|
|---|---|---|
|`standards`|`ROOT/vendor/standards/gf-0023-2020.pdf`，581 页。[教育部发布入口](https://www.moe.gov.cn/jyb_sjzl/ziliao/A19/202103/t20210318_520473.html)及 [本地副本对应的镜像](https://github.com/hanzi-chai/strokes/tree/main/G)|`order_cells.py`、`order_vector.py`、`visible_reference.py` 读取表序及逐笔可见红墨。`ROOT/vendor/strokes/G/README.md` 另列镜像上游扫描地址。|
|`standards`|同目录 `gbt-25741-2010-annex-b.pdf` 302 页、`gbt-25741-2010-annex-c.pdf` 323 页。[标准条目](https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=DB34CB2C5C377E35E3766A543724B767)及 [附录扫描来源](standards.md)|附录 B 为部首及部外码，附录 C 为全字码。两套表各 27,533 条。PDF 出处与页码见 [规范读表说明](standards.md)。仓内未见三份 PDF 的单独开放许可。|
|`author`|[作者 order.tsv](https://github.com/takushun-wu/han-ideographs-stroke-order/blob/9fda75e04642ea9aec17afa0434c91b2fd6a90df/order.tsv)，Git blob `41c07f0d46e08d554ff389275f833c1b9db87645`，SHA-256 `6fd0eb71a25d9e5387702a523df2e14312fd8f853d8a321ed7dc0f1db2c9e169`|上游 [LICENSE](https://github.com/takushun-wu/han-ideographs-stroke-order/blob/9fda75e04642ea9aec17afa0434c91b2fd6a90df/LICENSE) 为 CC0 1.0，列定义见 [README](https://github.com/takushun-wu/han-ideographs-stroke-order/blob/9fda75e04642ea9aec17afa0434c91b2fd6a90df/README.md)。本机永久缓存只见 `BOOK/order-reference.json`。|
|`glyphwiki`|`BOOK/external/kage/dump.tar.gz`，[GlyphWiki 归档](https://glyphwiki.org/dump.tar.gz)，114,968,274 字节，清单同时记录 `dump_newest_only.txt`、`dump_all_versions.txt` 两个成员的摘要|`kage.py` 需要压缩包指纹，固定版本部件需读历史表。许可与说明在同目录 `LICENSE.txt`、`README_en.txt`。滚动下载地址可能已指向其他快照。|
|`ids`|同目录 `IDS.TXT`，[BabelStone IDS](https://www.babelstone.co.uk/CJK/IDS.TXT)，Unicode 16.0，文件日期 2025-06-27，97,680 条|`region_data.py` 和 `standard_parts.py` 读取地区结构，文件头第 35–43 行有作者说明。|
|`animation`|`BOOK/external/printed/u<小写十六进制码点>.gif`，[汉字笔顺页](https://www.hanzipi.com/)，逐文件 URL、摘要及索引次序见清单|`observation-sources.json` 记录 95 次请求，91 份 GIF 和 4 条 404。`print_motion.py`、`movie_reading.py` 和 `film_details.py` 读取时序红墨。未见随文件保存的许可原文。|

`order.tsv` 共 29,167 行，按原顺序取第 2 列字头和第 5 列主字形笔顺。15 个字头含变体选择符，须保留整个键。26 行第 6 列另给 GB 字形笔顺，第 7 列为 GB 排序序号。JSON 仅保留主列，复查异体时要回到原 TSV。该表是作者提供的参考，附录、红墨与成稿的对照须分别留证。

### 辅助原件和必须另存的人工输入

- `tiers` 对应 `ROOT/vendor/gsc/gsc_tier_{1,2,3}.txt`，与 `GSC/data/gsc/gsc_level_{1,2,3}.txt` 相同。`current.py` 用于分级显示，非 CSV 顺序判据。原出处 [ben-hua/general_standard_chinese](https://github.com/ben-hua/general_standard_chinese/tree/ec5f981) 与 Apache-2.0 说明见 `GSC/data/gsc/{README.md,LICENSE}`。
- `rules` 包括正文及附录 A、GF 0012、GF 2001、GF 3003 和 `ROOT/vendor/strokes/G/gf-3002-1999.pdf`。前四项见 [读表说明](standards.md)。[GF 3002 公开节本](https://www.moe.gov.cn/jyb_xwfb/moe_2082/siju/yywzxxgls/ztzl_yywzgfbz/201001/W020150902457900316281.pdf) 仅 8 页，不能覆盖全表。
- `cjklib` 为 [tool 分支的 strokeorder.csv](https://github.com/skishore/makemeahanzi/blob/5a7889405a5dcfb4bd74f289db1d9bc4fe59abb2/public/cjklib/strokeorder.csv)，本地在 `ROOT/vendor/makemeahanzi-tool/public/cjklib`，头 14 行注明 LGPL 3 或更高版本。`plates` 对应 `BOOK/order12/hanzipi-u*.png` 36 张静态图。两者供 `order_families.py` 复查。另存的 `BOOK/external/printed/u593e.gif` 不在 95 条索引内。
- `labels` 指 31 个标注输入，含 `V2/bench/book/annex_b_radicals.tsv`、`V2/data/kai-patches.json`、5 组 `worklist.json`、`BOOK/shapes11/components.json`、`BOOK/order14` 与 `BOOK/order15` 的 `donors.json` 和各自 `labels/*.json`。其中有未纳入版本控制的文件。清单保存摘要，无法反推出原标注。
- `notices` 汇集本机找到的 15 份许可、声明和来源说明。项目主页、具体文件的授权说明、程序依赖和派生标注需分别保留出处。

## 在本地复建

在新的隔离工作树按顺序执行。先恢复所需原件和标注，或在建立 `BOOK` 目录后放回对应位置。下列上游脚本会写出中间文件，避免直接在现有书表上运行。使用 [v2 安装说明](../README.md) 和本地 Poppler。核对环境为 Python 3.11.15、Node 26.5.0、Playwright 1.66.1、Poppler 26.12.0，Python 包版本见 [requirements.txt](../requirements.txt)。

### 1. 建立字表

只重建外部材料时，用下列最小入口。它不读取任何成稿。`BOOK/vendor` 如已由 `prepare.py` 创建，可跳过建立链接。

```sh
mkdir -p "$BOOK"
ln -s "$V2/vendor" "$BOOK/vendor"
"$PY" -B - "$GSC/gsc_db.csv" "$ROOT/vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv" "$BOOK/input.json" <<'PY'
from pathlib import Path
import json, sys
from bench.book.prepare import inventory
csv, tsv, out = map(Path, sys.argv[1:])
rows = inventory(csv, tsv)
assert len(rows) == 11062
with out.open("x", encoding="utf-8") as f:
    json.dump(rows, f, ensure_ascii=False)
PY
```

若同时重建原墨、扩展结构库和递归环境，可改用完整入口。**这一步要求 `BOOK` 尚不存在，和上面的最小入口二选一**，恢复 `BOOK` 下外部材料应安排在本步骤之后。

```sh
"$PY" -B bench/book/prepare.py build/book_11062 --repo "$ROOT" --source build/dual_current --csv "$GSC/gsc_db.csv"
```

完整入口还要有 v2 的 `data/catalog.json`、相关 `data` 文件和 `build/dual_current` 中的 `results.json`、`summary.json`、`stroke-bank.npz`，以及 `summary.json` 所指轮次的 `pool.json`、`outline-bank.npz`、`quad-veto.json`。这些是项目历史状态。仅凭外部数据清单无法恢复先前的切分结果或人工审核记录。

### 2. 还原作者笔顺和印刷规范

[作者表投影工具](../bench/book/order_reference.py)支持本地文件、二进制标准输入和固定提交的 HTTPS 读取。指定 `--out` 时拒绝替换已有路径，`--check` 对已有文件逐字节比较。若已有本机 JSON 快照，可直接用 `python3 -B reports/reference_sources.py --only author` 校验。

```sh
# ORDER_TSV 指向保留原始 CRLF 行尾的 order.tsv
python3 -B bench/book/order_reference.py --source "$ORDER_TSV" --out "$BOOK/order-reference.json"
python3 -B bench/book/order_reference.py --source "$ORDER_TSV" --check "$BOOK/order-reference.json"
# 无本地原件时，可将 --source "$ORDER_TSV" 换成 --fetch，需 curl 和网络
```

```sh
GF="$ROOT/vendor/standards/gf-0023-2020.pdf"
C="$ROOT/vendor/standards/gbt-25741-2010-annex-c.pdf"
pdftotext -bbox "$GF" "$BOOK/official.html"
"$PY" -B bench/book/visible_reference.py -j 2
mkdir -p build/reading/annex-c
pdfimages -png "$C" build/reading/annex-c/page
pdftotext -layout "$C" build/reading/gbt-25741-2010-annex-c.txt
"$PY" -B bench/book/annex_codes.py build/reading
"$PY" -B bench/book/annex_reference.py
"$PY" -B bench/book/annex_b.py --prepare
```

`visible-standard/*.json` 保存每一笔印刷红墨的可见区域。另查 PDF 独立矢量对象时，可运行 `"$PY" -B bench/book/order_vector.py --glyph-centers --out "$BOOK/vector-aligned"`。矢量对象和印刷后真实可见的区域可能不同。

### 3. 恢复图元、部件与动画索引

放回 `BOOK/external/kage/dump.tar.gz`、`IDS.TXT`、四份 AnimCJK 文本和 `BOOK/external/printed` 下的 91 个 GIF。清单中的 `observations` 保留请求顺序和失败记录。只在输出索引不存在时使用 `--emit-observations`。

```sh
(
  cd "$BOOK/external/kage"
  tar -xzf dump.tar.gz dump_newest_only.txt dump_all_versions.txt LICENSE.txt README_en.txt
)
python3 -B reports/reference_sources.py --emit-observations "$BOOK/external/printed/observation-sources.json"
python3 -B reports/reference_sources.py --only mmh anim glyphwiki ids animation author
(
  cd "$BOOK"
  "$PY" -B -m bench.book.kage
  "$PY" -B -m bench.book.region_data
  "$PY" -B -m bench.book.standard_parts
  "$PY" -B -m bench.book.kage_order
  "$PY" -B -m bench.book.kage_components
  "$PY" -B -m bench.book.component_motion
  "$PY" -B -m bench.book.print_motion
  "$PY" -B -m bench.book.movie_reading
  "$PY" -B -c 'from bench.book.film_details import prepare; prepare()'
)
```

### 4. 重组外部逐笔参考

先恢复 `labels` 组。`DRAFT_REFERENCE_DIR` 将每批输入和产物固定在所属目录。每组先采样再拼装。汇总时拒收重复字头。

```sh
for n in 9 10 11
do
  DRAFT_REFERENCE_DIR="shapes$n" "$PY" -B "bench/book/draft_shapes$n.py"
  DRAFT_REFERENCE_DIR="shapes$n" "$PY" -B "bench/book/draft_shapes${n}_assemble.py"
done
for n in 14 15
do
  DRAFT_REFERENCE_DIR="order$n" "$PY" -B bench/book/order_external_motion.py collect
  DRAFT_REFERENCE_DIR="order$n" "$PY" -B bench/book/order_external_motion.py assemble
done
(
  cd "$BOOK"
  "$PY" -B -m bench.book.reference_atlas shapes9 shapes10 order14 order15 shapes11 --out external/printed/annotated-3.json
)
python3 -B reports/reference_sources.py --samples
```

`--samples` 检查每组 `reference/*.json` 的文件名与文件内容摘要，并逐字比较汇总 `axes` 和样本 `medians`。38 字共 646 笔，规范化轨迹 SHA-256 为 `186ce5b6630148b7b2fc0bb039d603caf3f8efb884200f70766c32594b1c69f0`。此项只检查外部样本复建一致性，不作为宋稿质量结论。

本次在临时目录核对了字表输入、GF 位置文本、附录 C 版面文本、作者表投影、动画索引、印刷部件表和逐帧读数，分别与现存副本逐字节一致。参考样本复用了 v2 已提取的 GF 逐笔页、附录 B/C 读数、GlyphWiki 图元及子集。5 组样本换根后核对了实际字形文件及轨迹。没有在本轮重新识别全部扫描页、重新展开整份 GlyphWiki 历史表或重新验收宋稿。

### 5. 与已有成稿做跨字体对照

此段还依赖已生成的 `BOOK/manifest.json`、所指稿件、`BOOK/data/catalog.json`、`BOOK/data/font-inputs`、MMH 校正标注、楷体字体链接和系统黑体环境。可在隔离书表目录按需运行。

```sh
(
  cd "$BOOK"
  "$PY" -B -m bench.book.bulk_quad manifest.json quad -j 2
  node "$V2/bench/book/screen.mjs" manifest.json screen "$ROOT"
)
```

## 整理公开目录时的边界

- `vendor/`、`build/` 及工作树之外的字体、扫描件、压缩包、图元库与动画应与源码分开清点。`BOOK/vendor` 和 `BOOK/external/kai/regular.ttf` 是链接，跟随链接打包会带入源文件。
- `BOOK/data/font-inputs`、`visible-standard`、`build/reading`、`order10/annex-b`、`gf-high`、`external`、`reference`、`origin`、`masks`、`screen`、`quad`、`witnesses`、图板及逐笔标注中可能含截取的图像、字形路径、完整坐标或本机路径。源码仓库里已有的 `data/catalog.json` 和 `data/kai-patches.json` 也需要单独清点。`.gitignore` 不能替代发布文件清单。
- 原有 `order14`、`order15` 部分 `origin/*.json` 记录了本机 GF 高清缓存绝对路径。`shapes11/sources.json` 也记录了本机部件表路径。更换根目录会连带改变来源、索引和汇总文件的摘要。归档时保留原始证据版本，公开目录仅放经核对的相对路径与摘要。不要直接复制原有来源记录。
- 精确复建应保留对应快照。滚动更新的 GlyphWiki、BabelStone、MMH、网页动画以及无对应发布包记录的本机字体，仅凭项目首页可能找不回相同字节。投影索引、摘要和失败请求记录无法补足丢失的原件或人工标注。
