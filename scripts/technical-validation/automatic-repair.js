// 自动抹平（恢复原生切口／边缘像素修正／模板贴附补边界）提交给 /api/repair 时的请求体：审查页、批量脚本共用，
// 保证两入口走同一套服务端语义——自动修正不写修桥草稿（草稿会挡住后续的部件来源更新），补丁记在候选上，基准变了就重算。
// 候选带部件迁移来源时标 automaticTransfer（服务端会核对来源仍在），否则标 automaticBoundary。显式人工修桥不走这里，仍写草稿。
export const AUTOMATIC_REPAIR_METHODS = ['pixel_boundary_correction', 'preserve_native_cuts'];

export function automaticRepairBody(candidate, {metrics, medians = null, patches = null} = {}) {
  if (!candidate || !metrics) throw Error('automaticRepairBody 需要候选与测量结果');
  const body = {char: candidate.char, revision: candidate.revision, metrics};
  if (medians) body.medians = medians;
  if (patches?.length) body.patches = patches;
  if (candidate.component_templates?.length) body.automaticTransfer = true;
  else body.automaticBoundary = true;
  return body;
}
