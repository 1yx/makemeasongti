import {bridgeKey} from './shared.mjs';

// 字形专用校正来自人工保存的桥。绑定轮廓哈希，字体变化后不沿用旧端点。
// ponytail: 仅覆盖有人工对照的字，更多样本证实共性后再推广。
const corrections = {
  固: {
    hash: 'e4f1f912676caa424458cf971d696e758e031205e3b052681e82b908cc1626a7',
    remove: [[[705.536,356.352],[642.048,365.568]],[[918.528,750.592],[851.968,763.904]]],
    add: [[[379.904,395.264],[374.784,365.568]],[[177.152,793.6],[169.984,763.904]]],
  },
  团: {
    hash: '40692a4e0a577434432f6db2a942361990e6fc837dade89fc12103109da84a8d',
    remove: [
      [[608.256,568.32],[543.744,568.32]],
      [[495.616,537.6],[608.256,537.6]],
    ],
    add: [],
  },
};

export function applyVerifiedBridgeTemplate(input, bridges) {
  const correction = corrections[input.char];
  if (correction?.hash !== input.hash) return null;
  const removed = new Set(correction.remove.map(bridgeKey));
  const retained = bridges.filter(bridge => !removed.has(bridgeKey(bridge)));
  return [...new Map([...retained, ...correction.add].map(bridge => [bridgeKey(bridge), bridge])).values()];
}
