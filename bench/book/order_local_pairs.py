"""Find a local left-fall paired with a right-fall on the wrong level.

This generator neither reads public reference samples nor certifies output.
It is confined to isolated, byte-pinned candidates in the current work set.
"""
from pathlib import Path

from order_witness import BOOK, digest, packet, read, save


OUT = BOOK/"order11"


def pair_above(a, b, c):
    # y is up. The second descending left stroke must be wholly on the
    # higher level at both endpoints, not just start a little earlier.
    if c[0][1]<=a[0][1] or c[-1][1]<=a[-1][1]:
        return False
    # Each axis really travels down, and both leftward sweeps overlap
    # in x so the two do not belong to different columns.
    if any(p[0][1]<=p[-1][1] for p in (a,b,c)):
        return False
    if max(a[-1][0],c[-1][0]) >= min(a[0][0],c[0][0]):
        return False
    gap = b[0][0]-c[0][0]
    span = (c[0][0]-c[-1][0])+(b[-1][0]-b[0][0])
    if b[0][0]>=b[-1][0] or not 0<gap<span:
        return False
    # Both tips of the higher sweep align better with the rightward
    # partner than their current counterpart, independently.
    return all(abs(c[j][1]-b[j][1]) < abs(a[j][1]-b[j][1]) for j in (0,-1))


def scan():
    files = read(BOOK/"manifest.json")
    table = read(BOOK/"data/catalog.json")["characters"]
    scheduled = set("".join(read(OUT/"queue.json")))
    tested,proposals = {},{}
    for k,filename in files.items():
        code=table[k]["code"]
        slots=[i for i in range(len(code)-2) if code[i:i+3]=="343"]
        if not slots:
            continue
        p=Path(filename)
        prior=packet(OUT/"glyphs",k)
        if prior.exists() and digest(prior)==digest(p):
            frozen=read(packet(OUT/"input",k))
            p=Path(frozen["source"])
            if digest(p)!=frozen["source_sha256"] or digest(p)==digest(prior):
                raise ValueError("缺少修订前的原稿 "+k)
        doc=read(p)
        if doc["char"]!=k or not len(code)==len(doc["strokes"])==len(doc["medians"]):
            raise ValueError("落盘稿与字表不符 "+k)
        found=[i for i in slots if pair_above(*doc["medians"][i:i+3])]
        sha=digest(p)
        tested[k]=dict(source=str(p),source_sha256=sha,slots=[i+1 for i in slots],
                       proposed=[i+1 for i in found])
        if not found:
            continue
        if any(j-i<=2 for i,j in zip(found,found[1:])):
            raise ValueError("重叠修订须分开核对 "+k)
        affected=[]
        for i in found:
            for field in ("strokes","medians"):
                paths=doc[field]
                paths[i],paths[i+2]=paths[i+2],paths[i]
            affected.extend((i+1,i+3))
        note=dict(changed=True,source=str(p),source_sha256=sha,strokes=affected,
                  basis="两个向左下行笔相互平行，较高的一撇与相邻右下笔的起末两端处于同一层。")
        if k in scheduled:
            if sha!=read(packet(OUT/"input",k))["source_sha256"]:
                raise ValueError("冻结版本已经改变 "+k)
            dest=packet(OUT/"glyphs",k)
            if dest.exists() and read(dest)!=doc:
                raise ValueError("与已有修订冲突 "+k)
            save(dest,doc)
            note.update(draft=str(dest),draft_sha256=digest(dest))
        proposals[k]=note
    info=dict(manifest_sha256=digest(BOOK/"manifest.json"),
              code_sha256=digest(BOOK/"data/catalog.json"), documents=len(files),
              positions=sum(len(v["slots"]) for v in tested.values()),tested=tested)
    save(OUT/"local-pairs.json",info)
    save(OUT/"candidates.json",proposals)
    print("documents",len(files),"tested",len(tested),"positions",info["positions"])
    print("changes",[(k,v["strokes"],v.get("draft_sha256")) for k,v in proposals.items()])


if __name__=="__main__":
    scan()
