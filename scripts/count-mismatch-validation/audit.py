#!/usr/bin/env python3
"""2.5: per-character audit of the 18 median-count mismatches.

For each char in scripts/data-validation/count-mismatches.txt, compare:
  - local TSV stroke count + five-category code (GF 0023-2020 transcription)
  - hanzi-chai expanded sequence (independent of TSV per chai-repertoire-validation)
  - makemeahanzi medians count and, where inferable, its shape intent
The output records which side deviates per char; final authority still rests
with the official GF 0023-2020原件 (not transcribed here).
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'app'))
from repertoire import Repertoire  # noqa: E402

FEATURES = ['横', '竖', '撇', '捺', '点', '折']


def main() -> None:
    chars = [c for c in (ROOT / 'scripts/data-validation/count-mismatches.txt').read_text() if c.strip()]
    catalog = json.loads((ROOT / 'data/catalog.json').read_text())
    rows = []
    for char in chars:
        entry = catalog['characters'][char]
        medians = json.loads((ROOT / 'vendor/makemeahanzi-medians' / f'{char}.json').read_text())['medians']
        tsv_n, chai_n, mma_n = entry['count'], len(entry['sequence']), len(medians)
        delta = mma_n - tsv_n
        # Classify the discrepancy: makemeahanzi has fewer strokes (merged) or more (split)
        kind = 'merged' if delta < 0 else 'split' if delta > 0 else 'equal'
        # Find collinear continuations: two medians whose head/tail nearly touch and
        # share direction are strong evidence that one规范笔 was split upstream.
        continuations = []
        for i, a in enumerate(medians):
            for j, b in enumerate(medians):
                if i >= j:
                    continue
                for head, tail, label in ((a[0], b[-1], f'{j}末→{i}头'), (a[-1], b[0], f'{i}末→{j}头')):
                    gap = ((head[0] - tail[0]) ** 2 + (head[1] - tail[1]) ** 2) ** 0.5
                    if gap > 12:
                        continue
                    def dir_of(m, point):
                        other = m[1] if m[0] is point else m[-2]
                        length = ((other[0] - point[0]) ** 2 + (other[1] - point[1]) ** 2) ** 0.5
                        return (other[0] - point[0], other[1] - point[1]), length
                    (d1, l1), (d2, l2) = dir_of(a, head), dir_of(b, tail)
                    if min(l1, l2) < 8:
                        continue
                    dot = (d1[0] * d2[0] + d1[1] * d2[1]) / ((d1[0] ** 2 + d1[1] ** 2) ** 0.5 * (d2[0] ** 2 + d2[1] ** 2) ** 0.5)
                    if dot > 0.94:
                        continuations.append({'pair': [i, j], 'joint': label, 'gap': round(gap, 2), 'cosine': round(dot, 3)})
        # Shortest medians are the likely split fragments (or merge leftovers);
        # record the two smallest by path length for the per-char audit.
        lengths = []
        for i, s in enumerate(medians):
            total = sum(((s[j][0] - s[j - 1][0]) ** 2 + (s[j][1] - s[j - 1][1]) ** 2) ** 0.5 for j in range(1, len(s)))
            lengths.append({'index': i, 'length': round(total, 1)})
        shortest = sorted(lengths, key=lambda x: x['length'])[:2]
        rows.append({
            'char': char, 'tier': entry['tier'],
            'tsv_count': tsv_n, 'tsv_code': entry['code'],
            'chai_count': chai_n, 'chai_features': ''.join(s[0] for s in entry['sequence']),
            'makemeahanzi_count': mma_n, 'delta': delta, 'kind': kind,
            'collinear_continuations': continuations,
            'shortest_medians': shortest,
            'medians_point_counts': [len(m) for m in medians],
        })
    summary = {
        'total': len(rows),
        'tsv_chai_agree': sum(r['tsv_count'] == r['chai_count'] for r in rows),
        'makemeahanzi_merged': sum(r['delta'] < 0 for r in rows),
        'makemeahanzi_split': sum(r['delta'] > 0 for r in rows),
        'rows': rows,
        'note': 'TSV 与 hanzi-chai 展开全部一致（chai-repertoire-validation 已全量核对）；差异均为 makemeahanzi medians 相对规范笔数的合并或拆分。是否为上游错误以 GF 0023-2020 原件为准，本报告不代替原件校勘。生产主流程以 TSV/字库笔数为目标，不采用 makemeahanzi 笔数。',
    }
    out = ROOT / 'scripts/count-mismatch-validation/report.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(summary, ensure_ascii=False, indent=1))
    print(json.dumps({k: v for k, v in summary.items() if k != 'rows'}, ensure_ascii=False, indent=1))
    for r in rows:
        print(f"{r['char']} tier{r['tier']} tsv={r['tsv_count']} chai={r['chai_count']} mma={r['makemeahanzi_count']} ({r['kind']})")


if __name__ == '__main__':
    main()
