/**
 * makemeasongti 产物类型定义。
 *
 * 最终发布条目（build/gsc_tier_{1,2,3}.txt，每行一个 JSON）只含三字段，
 * 与 makemeahanzi graphics.txt 格式兼容；1024 坐标，y 向上，基线 900。
 */

/** 单笔中线：至少两个 [x, y] 采样点，1024 坐标系。 */
export type Median = Array<[number, number]>;

/** 单笔轮廓：SVG path 字符串（M/L/Q/Z，显式闭合）。 */
export type Stroke = string;

/** 发布条目（每行一个 JSON）。 */
export interface GlyphEntry {
  char: string;
  strokes: Stroke[];
  medians: Median[];
}

/** build/coverage.json：组装覆盖清单。 */
export interface BuildCoverage {
  generated_at: string;
  totals: Record<'1' | '2' | '3', { target: number; accepted: number; missing: number }>;
  accepted_total: number;
  target_total: number;
  missing_chars: Record<'1' | '2' | '3', string[]>;
}

/** 候选状态（data/auto，中间态，不入发布包）。 */
export type MachineStatus =
  | 'awaiting_geometry'
  | 'machine_pass'
  | 'needs_review'
  | 'stale'
  | 'failed';

/** 验收决定（data/reviews，中间态）。 */
export type ReviewDecision = 'reviewed_pass' | 'automatic_pass' | 'needs_review' | 'skipped';

/** 桥搜索参考来源。 */
export type ReferenceSource =
  | { source: 'makemeahanzi-medians'; sha256: string; role: 'bridge_search' | 'correspondence'; resolved: boolean; attempts: number; score?: number; reason?: string }
  | { source: 'hanzi-chai-skeleton'; role: 'bridge_search'; resolved: boolean; attempts: number; score?: number; reason?: string };
