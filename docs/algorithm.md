# 从原字到可播放的笔画

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/engine/docs/algorithm-en.md)

字体给出一个区域，笔顺给出一串有方向的动作。两者之间缺少的关键信息是交叉处的归属。同一团墨，在「十」里需要让横、竖都贯穿，在一个接触点上则可能只属于其中一笔。单看合成图无法区分这两种情况。

## 边界

```mermaid
flowchart TD
  F[原字墨迹与部件结构] --> L[候选布局]
  D[其他字的样本和特征] --> L
  L --> S[按接缝分面和分配归属]
  S --> M[拟合有向中线]
  M --> G[(逐字 JSON)]
  G --> R[几何修订]
  R --> H[(新版本 JSON)]
  P[可编辑笔画方案与原字锚点] --> A[装配]
  A --> B[(重建 JSON)]
  G --> I[独立验收]
  H --> I
  B --> I
  E[独立原字副本、规范、字体与外部轨迹] --> I
  I --> Q{全表证据完整且一致}
  Q -->|是| T[按运笔方向拟合开放 SVG 路径]
  T --> U{落盘曲线复验通过}
  U -->|是| V[整卷数据]
  U -->|否| W
  Q -->|否| W[保留待复核字和笔号]
```

生成器能看见模板、候选分类、试切记录。验收器从文件重新读取路径，输入中没有候选排名、来源模板、原有通过标签和修复日志。共用代码限于文件协议、坐标、路径解析和基础几何。[`tests/test_independence.py`](https://github.com/1yx/makemeasongti/blob/engine/tests/test_independence.py) 检查验收模块及其公共依赖的导入关系。

## 1. 检索候选布局

入口为 [infer.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/infer.py) 和 [cut/split.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/split.py)。Python 与 Node 通过 JSON 交换逐字数据。

1. [`cut/library.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/library.py) 按需读取当前目标的部件骨架。一个样本笔画有笔名、来源部件、部件内序号和可用性标记。缺失测量会截断连续区间。
2. [`cut/retrieval/order_index.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/order_index.py) 用三套键分别表示完整的部件信息、笔名、量化走势。对每个有效起点保存一个后缀，按序排列。查询时用二分界定有共同前缀的候选，再恢复稳定的来源顺序。长序列只用于检索样本。查询长度不决定任何修复或放行。
3. [`cut/retrieval/transfer.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/transfer.py) 先排除目标字自己的样本，检查部件位置和多笔间的空间关系，再从常见笔画的大候选集里确定性抽样。笔画命中后，还要将轮廓拟合到当前原字的实际墨迹。
4. 有足够清晰的直接部件边界时，先查同一结构位置的样本。其余布局可沿笔序、走势、空间关系寻找。若一笔始终没有分到区域，再用完整部件标签检索。区域法还会检查每个部件是否恰好覆盖自己的墨迹。

### 从样本到落笔位置

[placement.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/placement.py) 决定哪些笔放在一起检索。[donor_projection.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/donor_projection.py) 将样本轮廓、导引线和相邻笔之间的接缝映到目标坐标。横线的纵向跨度、竖线的横向跨度可能为零。缩放时把退化轴放到目标框的中心，另一轴照常计算。

[projection.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/projection.py) 把原墨 `Ink` 和候选布局 `Projection` 分开。一次检索中的多种试切共用只读轮廓和栅格。`ProjectionMode` 给每种布局一个稳定编号。更换布局不会改写笔顺。

### 搜索策略

|策略|何时使用|搜索范围|
|---|---|---|
|`fast`|建立首稿基线|优先返回第一种可用布局|
|`wide`|布局有疑点|尝试替代布局、不同样本和部件对应|
|`deep`|研究难例|增加局部区域搜索、重分面、桥和锚点尝试|
|`adaptive`|默认批处理|先用 `fast`。缺稿或有未解切分问题时再跑 `wide`。前两者都缺稿，或最优稿的横尾与未解折笔共用可疑斜缝时，尝试 `deep`|

若有多个可用稿，先比较未解决的切分问题数，再比较中线回退次数，平局保留先前整稿。这个选择以整稿为单位。`search/` 中的 `unresolved` 为空也不能推出该字已通过。

## 2. 把原墨分配给笔画

[cut/mesh.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/mesh.py) 将候选笔缘贴近原轮廓的凹角，补上接触点之间的弦，生成待分配的小区域。投影和导引线给出初始归属。没有强匹配的区域仍要找到所属笔画，不能把邻笔已认领的墨迹直接借来填空。

交叉处的两条对角线可能把一块共享墨迹切成四个三角形。引擎先检查两个方向是否都有接续的原字笔缘。只有两条对边能接续时，眼前可能只有一条笔身，切线要保留。若两个方向都有依据，且没有其他切线经过内部，就试算整块墨迹的归属。通常，两条导引线应分别穿过两组对边，两笔也都能分到这块墨迹。

四条边都能接续时，原字还提供了额外的线索。例如「渡」的末两笔相交，一条导引线变形后从邻边穿出。只要两条线都穿入又穿出，总共穿过至少三条不同的边，且至少一条线贯穿一组对边，仍可把交叉区留成一整块。若初次分配只有一笔拿到这块墨迹，还须有一组平行的原字笔缘，后续才能让分区图沿等宽笔身连接两端。部件边界始终有效。需要穿过交叉区接续的直边、模板带来的真实切口都保留。

- [face_graph.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/face_graph.py) 用矩阵记录归属，每行是一个面，每列是一笔。交叉处同一行可有多列命中。两个面只在一点接触时，不能用这个点连接断笔。沿有公共边的面寻找墨内通路，重新分配剩余碎片。
- [`cut/joins/`](https://github.com/1yx/makemeasongti/tree/engine/src/songti/cut/joins) 区分穿过、相接、共边和折角。[`ownership.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/ownership.py) 协调交界处的归属，[`bar_ends.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/bar_ends.py) 和 [`diagonal_ends.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/diagonal_ends.py) 分别处理横竖笔端和斜笔端。
- [`cut/regions/`](https://github.com/1yx/makemeasongti/tree/engine/src/songti/cut/regions) 对局部框格、横栏、纵向柱和有缺口的区域提出其他分配。完整笔画优先于空笔，再看断裂、孔洞、方向以及形态异常。
- [`cut/features/`](https://github.com/1yx/makemeasongti/tree/engine/src/songti/cut/features) 用基本形态、头尾衬线、头尾覆盖五个维度组织样本，并比较整体与局部外形。这些量只对生成阶段有意义。
- [`cut/recovery.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/recovery.py) 协调候选修复。[`cut/roles.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/roles.py) 处理同类笔画的位置互换。同部件内须有明确几何顺序。跨部件时一次交换须能恢复两个独立区域，且原有接缝不得支持当前归属。边界与中线始终成对移动。

### 怎样合并备选墨区

[draft_regions.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/draft_regions.py) 在一次深度搜索内部尝试组合局部解。先看两稿中每笔增减的面积，把发生墨迹交换的笔号连成一组。只有两稿中整组的墨迹并集一致、替换后疑点减少，才尝试这次组合。每笔的轮廓和中线一同移动。一个样本可能提供多笔，所以按实际笔号截取来源区间，不能用样本序号索引笔画。

组合后重新检查全字。区域搜索中，直接候选和组合候选采用相同的规则。超过 9 个笔号有疑点时跳过逐点修补。

### 如果一个部件始终缺笔

先查 `search/` 的缺笔位置。整字对齐良好时，仍可能有一块独立墨区的位置和结构草图相差很远。[`_Search`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/split.py) 给每个字单独保留备选稿。只有深度搜索中的常规候选全有空笔，才尝试保留一份完整但仍有疑点的区域稿。每笔都须有有效的轮廓和导引线，合成后覆盖原墨，且不能用整笔重复填补空位。

若仍无稿，[`detached_retry`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/fallback.py) 尝试分离的部件。它要求部件角色和相对笔位一致，连通块及孔洞数相符，投影重叠面积超过两边各自面积的一半。符合条件的样本可按每个墨区的分布单独对齐。非线性变形会让旧接缝失效，因此要从原字凹角重建接缝。每个部件的各笔合并后须还原所分配的区域。详见 [islands.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/islands.py)。

在零散墨区也找不到解时，[fallback.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/fallback.py) 还会直接从原字提出分笔。

1. [continuity.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/continuity.py) 连接凹角。两端的笔缘要能延续，接缝的开区间须在墨内。只在现有接缝的对齐程度发生变化时试算一次。若一个中心面有四条不同的臂，按绕行顺序接通对臂，让两笔共享中心面。遇到孔洞、回路或缺臂则放弃该解释。
2. 多个接缝可能同时出现，直接跳过目标笔数。若没有精确分区，[contact_search.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/contact_search.py) 从笔数最接近的分法出发，尝试增减至多三条接缝。新增接缝须位于单一区域内。例如一笔下端分叉，凹处的两条边都朝远离横栏的方向延伸，可沿竖干向上找到分叉的起点。贯穿核心的边界始终保留。
3. 区域还没有笔号。[bands.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/bands.py) 检查上下或左右部件的独立墨区，只有整块位置、每组笔数和结构路径都吻合才限制匹配范围。[pairing.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/pairing.py) 用匈牙利算法求全体笔位与墨区的一一对应，同时考虑粗位置、框的尺度、局部形状和候选覆盖。某个笔型没有可用样本时，用输入骨架提供方向和大致笔身。没有完整匹配就保留缺稿。

以上只决定能否生成一份可查看的候选。未解问题随候选保存，独立验收重新判断每笔是否正确。

## 3. 从轮廓量中线

入口为 [js/fit.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/fit.mjs)。先把分面的折线贴回原字曲线，再在单笔内部量测。导引线可用于校验长度、辅助定向、必要时回退，不能把旧图形的中线当成本笔已经合格的证据。

|位置|作用|
|---|---|
|[`js/restore.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/restore.mjs)|将可对应的原生曲线还原到候选边界|
|[`js/median/grid.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/grid.mjs)、[`skeleton.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/skeleton.mjs)|栅格化，求距离场，细化并收缩成端点、交叉点与像素链|
|[`js/median/trace.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/trace.mjs)、[`route.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/route.mjs)、[`body.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/body.mjs)|剪短支，连接局部断口，从骨架主路径和原墨测出有效笔身|
|[`js/median/legs.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/legs.mjs)、[`segments.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/segments.mjs)、[`axes.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/axes.mjs)|按转折分段，估计各段主轴|
|[`js/median/stations.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/stations.mjs)、[`turns.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/turns.mjs)、[`chain.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/chain.mjs)|沿法线测两侧边，避开衬线和粘连区，连接各段转折|
|[`js/median/caps.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/caps.mjs)、[`finish.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/finish.mjs)|计算起收点，整理轨迹和测量说明|
|[`js/ti-median.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/ti-median.mjs)|按参考笔缘拟合提和类似提的上行段|
|[`js/direction.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/direction.mjs)、[`median-outside.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median-outside.mjs)|校正方向，局部回收越界点|

### 横尾和撇头共用衬线

把「妈」的第三笔单独拿出来看，横的下缘应当水平。如果沿着撇头与横尾之间的斜缝切开，横尾会向下鼓出一块，撇头也会缺一角。[shared_serifs.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/shared_serifs.py) 在曲线还原、笔位确定后处理这种接缝。它沿撇的左缘向上延伸，将原来的下弧留给撇，再从横的尖端接一段与笔身下缘相切的回弧。两笔共用衬线的一部分。在「妈」里，横盖住了撇头，自己的收笔仍然完整。五项特征中，撇的「起笔被遮挡」为「有」，横的「收笔被遮挡」为「无」。

若邻笔截短了横尾，先推算完整尖端的位置，再沿实际接缝截回。只重定位撇的起点和横的终点。两笔合并后的墨迹必须保持不变，共享区域不能占用第三笔。任一条件不满足，保留原稿。搜索记录的 `shared_serifs` 列出调整后的笔号，从 1 起算。验收器另读落盘字稿进行检查。

类似的斜缝还可能来自误切的折笔。例如，把横撇拦腰切开，前半段可能被当作一横。如果横的回弧经过斜缝接到下缘，斜缝另一侧恰好是尚未切好的折笔，搜索记录会用 `split_turns` 标出这两个笔号。默认搜索会再尝试一次局部重分，只有所有切分问题都得到解决，才采用这次生成的整份字稿。仍有疑问时保留原候选。两种结果都要独立验收。

形态测量单独存放。[`stroke-forms.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/stroke-forms.mjs) 分类单笔外形，[`stroke-contacts.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/stroke-contacts.mjs) 记录与邻笔的接触。[`stroke_dimensions.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/stroke_dimensions.mjs) 汇总结果。它们使用轮廓、笔名和中线，供样本检索与候选比较使用。

等长的导引线可以方向相反。中线计算不会按长度复用其他输入的方向。[`tests/median.test.mjs`](https://github.com/1yx/makemeasongti/blob/engine/tests/median.test.mjs) 在同一进程连续送入正向、反向、再正向的引导线。

## 4. 两种修订

**自动几何修订**从 [repair/rules.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/rules.py) 进入。只把原墨、轮廓和中线交给规则。`revise` 保留输入文件，在新目录写出候选和父文件指纹。局部修复也可能影响邻笔，任何变化都应重新验收。修订前后可以同时送入 [`inspect_samples`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/runner.py) 做盲测。

默认修订依次处理原路折返、贯穿的竖干、墨内折角、分叉、笔肩、接缝、平行横画次序和竖笔起笔处的斜接缝。[`repair/edges.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/edges.py) 集中维护 SVG 边段、控制点和端点操作。[`repair/curves.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/curves.py) 将能明确对应原字采样点的折线还原为曲线。[`repair/caps.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/caps.py)、[`corners.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/corners.py) 和 [`contact.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/contact.py) 分别协调笔端、折角和邻笔调整。其余可选方法需要显式选择。每次实验的 `summary.json` 记录实际执行顺序。

例如，框左上角可能既像竖笔的笔头，也像横折的起笔。`stems` 转移这块墨时不会重拟中线，所以先沿上下两条横边确定切开后还会保留的水平区间。横折起笔必须已处在这段区间内，且下一段向右，才允许把左侧的墨划给竖笔。[框角测试](https://github.com/1yx/makemeasongti/blob/engine/tests/test_frame_entry.py)用相同的两个轮廓、不同的起笔轨迹展示这个区别。独立验收另外测量整条中线和每笔的邻接关系。

两笔交叉时，重建的一侧笔缘可以补回对方已经覆盖的区域。如果第三笔也占用要补的面积，双笔证据就不足以支持这次重建。端点之间交换墨区时，也先检查是否涉及第三笔。只在边界上相触仍可处理。见[交叉与端点测试](https://github.com/1yx/makemeasongti/blob/engine/tests/test_crossing_ownership.py)。

[rows.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/rows.py) 处理共用一根竖笔的横画。两条中线要在各自笔身内部相交，交点也必须落在两笔的墨迹内。沿竖笔从上到下排出至少三道间距相近的横画，且竖笔的书写次序在它们之前或之后。只有其他横画的次序都一致，恰有一对颠倒时，才成对交换轮廓与中线。只有两横、端点相触、间距悬殊或交换相互冲突时保留原稿。整个过程不读取字名或笔名。跨部件的两个笔位只因共用一条贯穿笔而建立联系。

[斜接缝规则](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/stepped_caps.py)检查竖笔起笔处有没有一小段多余的水平边。邻笔必须保有完整斜边，两端都落在原字墨迹的边界上。只有台阶下的三角形恰好是两笔的全部重叠区，且没有第三笔占用时，才让竖笔沿整条斜边接合。[`stepped-caps` 修订](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/stepped_caps.py)把同一规则用于已有成稿，保留曲线和中线。

**[笔画方案](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README.md)**从 [art.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/art.py) 进入。边界可以指向原字控制点，也可以直接写接缝的坐标。方案包括有序轨迹，能够保存人工确定的归属。装配器只展开这些数据，检查路径和版本。它不会把某个字的方案注入通用搜索。

## 5. 独立验收

[inspect/runner.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/runner.py) 首先核对字符、笔数、绝对路径命令和有限坐标。空缺稿与格式错误单列。浏览器只接收可读的文件。二者的分母可以不同。

1. **原墨与屏幕**。[`screen.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/screen.mjs) 分别绘制原字与各笔的并集。一次直接以 100 px 渲染，一次以 400 px 渲染后按 4 × 4 网格平均。逐像素检查透明度差，达到 160/255 才作为明显缺墨或溢墨记录。另用独立超采样和轮廓几何检查内部归属、中线越界、自交、回折及遗漏。
2. **四象限对照**。文津成稿、外部逐笔轨迹、黑体-简轮廓、文楷轮廓各提供一类证据。外部逐笔轨迹能对照笔位与方向。两种静态字形只辅助判断结构。浏览器通过 CDP 检查指定的系统字体是否可用，不能静默换成另一套字体。
3. **笔序和运动**。先确定适用的笔顺码。规范表内还核对逐笔位置和印刷层。外部轨迹有冲突时检查独立的 KAGE 笔段、规范附录及有来源的逐笔资料。[`inspect/witness.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/witness.py) 保留原始发现和解除疑点的证据。资料不足的字停在复核队列。
4. **验证证据归属**。[`volume.py`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/volume.py) 检查文件内容、原墨指纹、浏览器结果、对照来源、验收实现、逐笔证据与字表顺序。局部复验无法发布成整卷。`check` 可离线验证交付副本，本身不产生新的验收结论。

[接缝验收](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/passage.py)从落盘轮廓测量两笔的实际重叠区。若一小块重叠墨迹位于原字边界，紧邻两笔的共有边，靠近竖笔起点却避开两条运笔轨迹，即使整字外形不变，也会报告侵入的笔号和邻笔。[对照测试](https://github.com/1yx/makemeasongti/blob/engine/tests/test_stepped_caps.py)覆盖切分器不会自动修复的弧形凸起，以及应当保留的正常交叉。

### 从点列到 SVG

[拟合器](https://github.com/1yx/makemeasongti/blob/engine/src/songti/centerline.py)保留起收点和明显折角。直线段用 `L`，平滑段尝试二次或三次贝塞尔曲线。若原来相邻两点的连线擦过凹形笔缘，[导出器](https://github.com/1yx/makemeasongti/blob/engine/src/songti/centerline_export.py)会尝试在两点间向笔画内部弯曲。

[独立检查](https://github.com/1yx/makemeasongti/blob/engine/src/songti/centerline_check.py)重新读取文件，用曲线二阶导数给出采样误差上界，检查墨迹覆盖、自交与端点。沿原始点列和新路径各走完全程的相同比例，比较两点间的距离。100 像素字框内偏差超过 0.2 像素时，保留字和笔号供复核，整卷停止导出。

## 6. 为什么多跑几轮仍会停住

模板数量增长能补齐少见笔形，无法纠正所有位置偏差。如果布局把一个点挪到邻笔上，原墨总面积仍可能完全一致。下一次搜索继续沿用这个布局，重复的形态评分就很难指出问题。反过来，生成时没有找到足够同类样本，也不代表落盘稿一定有错。

追查问题时分别看 `search/`、`edits/`、`evidence/`。先定位丢失发生在哪一步，再提出能跨字成立的几何条件。报告时按唯一字和明确笔号计数，不累加重试次数。
