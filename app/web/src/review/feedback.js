// 审查页退回意见的纯逻辑（ReviewPage.tsx 用，node 测试直接引）：本次意见与历史记录分开。
// - 输入框每次切字或换 revision 都清空，不拿上一次的机器复判或人工意见预填；
// - 机器复判与历史意见只读展示，并标明来源；
// - 退回（needs_review）留空时显式记为「未描述」，不再落「人工审查需修复」这种看不出是谁写的文案。
export const EMPTY_FEEDBACK = '未描述';

export function submissionReason(text, decision) {
  const trimmed = String(text ?? '').trim();
  if (trimmed) return trimmed.slice(0, 2000);
  return decision === 'needs_review' ? EMPTY_FEEDBACK : '';
}

// 历史记录的只读说明：机器复判（rejudged 或「历史复判」起头）与人工意见分开标。
export function describePrevious(record) {
  if (!record || !record.decision || record.decision === 'pending') return '';
  const reason = String(record.reason || '').trim();
  if (record.rejudged || /^历史复判/.test(reason)) return reason ? `机器复判（不是人工意见）：${reason}` : '机器复判（不是人工意见）';
  const label = {needs_review: '上次人工退回', skipped: '上次人工跳过', reviewed_pass: '上次人工验收', automatic_pass: '自动落盘'}[record.decision] || `上次记录（${record.decision}）`;
  return `${label}：${reason || EMPTY_FEEDBACK}`;
}

// 加载序号：快速切字时只有最后一次请求的响应可以落状态，过期响应不得覆盖正在编辑的字。
export function createLoadSequencer() {
  let current = 0;
  return {begin() {return ++current;}, isCurrent(ticket) {return ticket === current;}};
}
