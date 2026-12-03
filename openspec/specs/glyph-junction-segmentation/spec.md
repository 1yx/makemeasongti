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
