# glyph-junction-segmentation Specification

## Purpose

为默认生成路径规定从字形轮廓恢复局部交点的可观察结果，使两笔在交叉带各自连续、端接笔画在正确位置收笔、衬体归入所属笔身，并允许用已复核字逐笔检验生成结果。

## Requirements

### Requirement: Recover supported crossing bands independently of initial ownership

生成器 SHALL 根据原生侧切和轮廓证据恢复缺边的交叉带，即使初次对应无法识别横画主人。横和穿过它的笔画各自在带内连续并重叠。

#### Scenario: One or more incomplete bands
- **WHEN** 默认生成央的底横或冉的顶横、中横，原生侧切存在但缺连接桥
- **THEN** 每处横画的左右两臂归同一横画，穿过的笔画贯通，冉的中横与中竖各归正确槽位

#### Scenario: A corner resembles a crossing
- **WHEN** 局部仅有折角或端接，缺乏两笔贯穿的轮廓证据
- **THEN** 生成器保留该折角或端接，不在此处补成四臂交叉

### Requirement: Preserve supported terminal cuts through candidate selection

生成器 SHALL 在桥搜索和部件模板选择后保留有端接证据的切分或等价边界，并允许替换切断同一笔的错误原生桥。

#### Scenario: Transfer from 却 to 去
- **WHEN** 默认生成去并使用却的模板
- **THEN** 竖在平底结束，撇颈保持分离，底横左段归横，模板斜切不能将它并进竖

#### Scenario: Incorrect native corner cut
- **WHEN** 东的原生斜切分开撇折的两段
- **THEN** 最终切分保全撇折和竖钩上段，两处交叉的横段各归本笔

### Requirement: Attach a serif to the supporting stroke

生成器 SHALL 根据局部轮廓把丫类竖顶衬体归入竖画，生成沿笔身行进的有向中线。

#### Scenario: 丫 at the upper junction
- **WHEN** 无草稿生成丫
- **THEN** 撇止于竖顶且末段无回勾，竖包含右侧衬体，中线从笔身起笔且不绕行衬尖

### Requirement: Reproduce the seven approved stroke decompositions

默认生产入口 SHALL 在隔离数据目录中从零生成友、去、东、央、冉、甩、丫，使用常规源字体和独立模板。七字人工结果仅供生成结束后的对照。

#### Scenario: Default generation acceptance
- **WHEN** 移除目标字草稿、缓存候选、自身模板及人工笔序、方向和中线覆盖后逐字生成
- **THEN** 七字各自的笔数、笔序、方向、交点归属及中线路径与人工基准等价，回读新候选均为 ✓，1024 浏览器测量每字缺失和溢出各 ≤3 像素

### Requirement: 交点切刀就地取材

生成器 SHALL 在默认路径出结果后核对每条后加的桥：它与同一交点上被弃用的原生切刀共用端点时，在该交点换回原生切刀重切并重做对应；换回后笔数不符时，可再去掉一对共用端点的原生切刀或一条原生切刀凑回笔数后再重切。重切结果 SHALL 在笔数正确、无提取错误、逐笔违例（名形矛盾、与同部件已验收实例相比的笔长不符）减少且不新增阻断原因时才采用，并记下换掉的桥与换回的桥。校验不过时 MUST 保留原结果。

#### Scenario: 点被拉成长条

- **WHEN** 遥 的默认路径里有一条从上一个交点连到点与撇交点的长桥，而两点之间那条几个单位长的原生切刀被弃用，第 2 笔（点）的中线因此长过 200
- **THEN** 去掉长桥、换回那条原生切刀重切，第 2 笔成为独立的短点，候选记下这次替换

#### Scenario: 交叉带的连桥吞了四侧切刀

- **WHEN** 邀 的 攵 部横与撇交叉处只留下一条横向连桥，交叉四侧的原生切刀都被弃用，横、撇、捺三笔的中线各自偏到别的笔上
- **THEN** 换回交叉处的原生切刀，再去掉 方 右下角一对共端点的原生切刀凑回笔数后重切，三笔各自连续，候选记下换回与去掉的桥；采用条件不满足时保留原结果并留下核对记录

#### Scenario: 连桥本是交叉带所需

- **WHEN** 拷 或 抛 的交叉带里横的外段靠后加的斜桥才得以连续，该处没有被弃用的原生切刀
- **THEN** 结果不变，不触发替换

### Requirement: 交点小块按归属约定择一

生成器 SHALL 对三条原生切刀围成三角、默认路径取了其中一条的交点，按已验收数据量出的归属约定（起笔的竖类笔拿到与斜笔相交处的小块）决定取舍；约定不够一致时 MUST 不判。改取另一条后 SHALL 按上一条要求同样的条件校验采用。

#### Scenario: 竖顶少了交点小块

- **WHEN** 还 的不 部竖与撇相交处围成三角的三条原生切刀里，默认路径取了让撇留下交点小块的那一条，第 3 笔（竖）的顶上缺这块
- **THEN** 改取让竖拿到小块的那一条重切，第 3 笔与人工验收产物的中线逐点一致，候选记下改取的桥

#### Scenario: 归属约定在已验收数据里不一致

- **WHEN** 该类交点的小块归属在已验收数据里一致率不足九成五（量得 89%）
- **THEN** 不按归属改取，只留对照记录
