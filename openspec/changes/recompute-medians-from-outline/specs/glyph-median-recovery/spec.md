# Spec Delta

## REMOVED Requirements

### Requirement: 折笔中线顺两腿走到笔尖帽中心再折回

**Reason**: 人工标准（练 1/2、乡 2、东 3、乃 1、编 9、元 4 等 31 笔）表明折笔中线应是两腿各自截面的正中、在并笔区按几何连接（拐角切角、撇折接头在脚的中段），而不是走到折尖帽中心再折回；该规则产物的中线相对人工标准偏 45–140 单位，新规则（`outline-stroke-medians`）取代它。

**Migration**: 生成器改为在定稿前用按腿量截面中点的规则替换每一笔的中线；2026-12-13 用户定新算法全部取代旧算法：`OUTLINE_MEDIANS` 开关、收尾的 `foldMedianPass` 与诊断脚本 `fold-tip-scan.mjs` 删除；`acute-fold-median.mjs`、`fold-median.mjs` 只作为生成中途在追踪中线上做的折笔修补保留（影响交界缺口的归属，folded-stroke-median-sampling D23）。现有回归 `fold-notch.test.mjs`（练 第 5 笔）、`crossing-group.test.mjs`（绢）的预期改为新规则的结果。

## ADDED Requirements

### Requirement: 折笔中线按两腿各自量取、不折回到笔尖

生成器 SHALL 对折笔（撇折、横撇、横折、横折钩、竖钩、竖弯钩、横折折折钩等）按 `outline-stroke-medians` 的规则给出中线：每条腿只用本腿的两条边量截面中点，在并笔区哪条腿的边消失就停在哪里，相邻腿按几何连接（交点、内圆角骨架弧、平行于脚左侧衬线的接头）；不再要求追踪中线的折角到达折尖顶点或帽中心。新规则启用时 MUST 不再运行「走到笔尖帽中心再折回」的替换；关闭时 MUST 恢复原行为并保持从前产物逐点相同。草稿整笔覆盖或手定端点的笔 MUST 不动。

#### Scenario: 撇折的折角不到笔尖

- **WHEN** 练 第 1 笔撇折按新规则生成
- **THEN** 中线的最左点在脚的中段而不是折尖顶点，撇段与折段各自连续、全程在区域内；`fold-tip-scan` 报告的折角到顶点距离只作记录，不触发替换

#### Scenario: 模板接管的撇折

- **WHEN** 绢 的两笔撇折由 纠→纟 模板接管
- **THEN** 轮廓与笔序仍随模板，中线按新规则从模板轮廓量出，不要求折角离顶点不超过 20 单位
