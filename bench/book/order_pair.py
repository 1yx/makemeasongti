"""Find cross-assigned short 人 pairs in currently published glyphs."""

from shapely.geometry import LineString,Point
from itertools import permutations

def neighboring_pairs(sequence, medians):
    """Detect two 人 components whose left/right diagonal starts cannot connect.

    Compare only local two-stroke components and candidate nearby diagonals.
    This generates arrangements for review. It never accepts a candidate.
    """
    for i in range(len(sequence)-1):
        if sequence[i][1:]!=["人", 0] or sequence[i+1][1:]!=["人", 1]:
            continue
        if i+3>=len(sequence) or sequence[i+2][1:]!=["人", 0] or sequence[i+3][1:]!=["人", 1]:
            continue
        slots=range(max(0,i-2),min(len(medians),i+6))
        left=[j for j in slots if sequence[j][0]=="撇" and medians[j][0][0]>medians[j][-1][0]]
        right=[j for j in slots if sequence[j][0]=="捺" and medians[j][0][0]<medians[j][-1][0]]
        if not {i,i+2}<=set(left) or not {i+1,i+3}<=set(right):
            continue

        def distance(a,b):
            return round(LineString(medians[a]).distance(Point(medians[b][0])),2)

        def options():
            for a,c in permutations(left,2):
                x,y=medians[a][0]
                u,v=medians[c][0]
                if x>=u or abs(y-v)>.25*(u-x):
                    continue
                for b,d in permutations(right,2):
                    if medians[b][-1][0] >= medians[c][-1][0]:
                        continue
                    one,two=distance(a,b),distance(c,d)
                    if max(one,two)<.17*(u-x):
                        yield a,b,c,d

        original=[distance(i,i+1),distance(i+2,i+3)]
        if max(original)<100:
            continue
        choices=list(options())
        if len(choices)!=1:
            continue
        picked=choices[0]
        assigned=dict(zip(range(i,i+4),picked))
        remaining=set(picked)-set(assigned)
        incoming=set(assigned)-set(picked)
        for style in ("撇","捺"):
            targets=sorted(j for j in remaining if sequence[j][0]==style)
            sources=sorted(j for j in incoming if sequence[j][0]==style)
            assert len(sources)==len(targets)
            assigned.update(zip(targets,sources))
        changed=sorted(j for j,k in assigned.items() if k!=j)
        if changed:
            yield dict(targets=[j+1 for j in changed],sources=[assigned[j]+1 for j in changed],
                       before=original,after=[distance(*picked[:2]),distance(*picked[2:])])


if __name__=="__main__":
    from pathlib import Path
    from order_roll import BOOK, digest, read, save

    atlas=read(BOOK/"data/catalog.json")["characters"]
    report={}
    for k,p in read(BOOK/"manifest.json").items():
        seq=atlas[k]["sequence"]
        if sum(t=="人" for _,t,_ in seq)<4:
            continue
        steps=list(neighboring_pairs(seq,read(Path(p))["medians"]))
        report[k]={"source":str(p),"source_sha256":digest(Path(p)),"options":steps}
    save(BOOK/"order5/pair-check.json",report)
    print(len(report),"".join(k for k,v in report.items() if v["options"]))
