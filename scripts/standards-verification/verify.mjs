import fs from 'node:fs';
import assert from 'node:assert/strict';
import {bytes, sha, tsvRows, codeKey} from '../validation-inputs.mjs';

const SAMPLES = {
    'p40': {
        '约': '1121354', '玘': '1121515', '场': '1121533', '玛': '1121551',
        '形': '1132333', '进': '1132454', '戒': '1132534', '吞': '1134251',
        '远': '1135454', '违': '1152454', '韧': '1152534', '划': '1153422',
        '运': '1154454', '扶': '1211134', '抚': '1211135', '坛': '1211154',
        '挎': '1211154', '技': '1211254', '坏': '1211324', '抔': '1211324',
        '坭': '1211345', '抠': '1211345', '坜': '1211353', '扰': '1211354',
        '掘': '1211355', '拒': '1211515',
    },
    'p300': {
        '谖': '45344311', '谗': '45352514', '谙': '45414311', '谚': '45414311',
        '谛': '45414354', '谜': '45431234', '谝': '45451342', '谓': '45521344',
        '逑': '51124134', '速': '51241344', '敢': '51221112', '尉': '51311231',
        '屠': '51312132', '艴': '51532351',
    },
}
// OCR-visible failure modes classified during collection (not TSV errors):
const OCR_MISREAD = {
    '约': '纟首笔被误读为 1 1', '场': '纟首笔误读', '划': '戈部首笔误读',
    '挎': '9 笔序列只读出 7 位', '坭': '尼部合并误读', '掘': '屈部截断',
    '逑': '与速重复，行错位', '速': '与逑重复，行错位',
}

const destination = new URL('report.json', import.meta.url);
const report = {
  "date": "2026-11-16",
  "source_pdf": "vendor/standards/gf-0023-2020.pdf",
  "source_url": "https://raw.githubusercontent.com/hanzi-chai/strokes/main/G/gf-0023-2020.pdf",
  "source_sha256": "0ff0890afc34c5e486edeebafb05350dec69a7bf0d1d75044d7d3f7b722ec3d0",
  "pdf_note": "581 页扫描件，无文字层；核对基于 150 dpi 渲染页的视觉 OCR 抽样",
  "verdict": "40 字抽样中，TSV 与原件扫描的全部不一致均可归因于 OCR 误读（纟/戈首笔、长序列截断、行错位），且 TSV 序列与部件结构一致；未发现 TSV 转录错误证据。这是 0.5% 抽样，不构成全量校勘；全量转录核对仍待完成。"
};
assert.equal(sha(bytes(report.source_pdf)), report.source_sha256);
const tsv = new Map(tsvRows().map(row => [row.汉字, row[codeKey]]));
report.rows = Object.entries(SAMPLES).flatMap(([page, samples]) => Object.entries(samples).map(([char, ocr]) => {
  const code = tsv.get(char).replaceAll(' ', '');
  return {page, char, ocr, tsv: code, exact: ocr === code,
    prefix_consistent: code.startsWith(ocr) || ocr.startsWith(code), ocr_note: OCR_MISREAD[char] || ''};
}));
report.sampled_chars = report.rows.length;
report.exact_matches = report.rows.filter(row => row.exact).length;
report.prefix_consistent = report.rows.filter(row => row.prefix_consistent).length;
fs.writeFileSync(destination, JSON.stringify(report, null, 1));
console.log(JSON.stringify({...report, rows: undefined}, null, 1));
