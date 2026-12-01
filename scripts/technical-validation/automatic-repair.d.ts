// 自动抹平请求体构造器的类型声明（审查页经 @scripts 别名引入；.js 本体是页面与批量脚本共用的纯函数）。
export const AUTOMATIC_REPAIR_METHODS: readonly string[];
export interface AutomaticRepairCandidate {char: string; revision: string; component_templates?: readonly unknown[];}
export interface AutomaticRepairParts {metrics: object; medians?: unknown; patches?: unknown;}
export function automaticRepairBody(candidate: AutomaticRepairCandidate, parts: AutomaticRepairParts): Record<string, unknown>;
