# 草稿区域与方向往返一致

## ADDED Requirements

### Requirement: 草稿区域与方向往返一致

系统 SHALL 在遣从无草稿候选预览并保存后重建时满足以下条件：每一笔首末点与预览一致，仅显式翻转的笔改变方向。各区域身份稳定，中线覆盖仍属于所选轮廓，预览不落盘。

#### Scenario: 遣从无草稿候选预览并保存后重建
- **WHEN** 遣从无草稿候选预览并保存后重建
- **THEN** 每一笔首末点与预览一致，仅显式翻转的笔改变方向

#### Scenario: 屑在同一组桥上改变 order 或 median_overrides
- **WHEN** 屑在同一组桥上改变 order 或 median_overrides
- **THEN** 各区域身份稳定，中线覆盖仍属于所选轮廓，预览不落盘
