"""Find connected triangular bar/branch interfaces, from outlines alone."""
from collections import Counter
from pathlib import Path
from bench.book.review_ragged import read,allowed,existing,write,TARGET,sha
from bench.book.review_join import segments,end


def possible(path,trace):
    if len(trace)<2 or trace[1][0]<=trace[0][0] or abs(trace[1][1]-trace[0][1])>2:
        return False
    ring=segments(path)
    for n,t in enumerate(ring):
        if t[0]!="L" or ring[n-1][0]!="L" or ring[n-2][0]!="L" or ring[(n+1)%len(ring)][0]!="L":
            continue
        e,a,b,c,d=map(end,(ring[n-3],ring[n-2],ring[n-1],t,ring[(n+1)%len(ring)]))
        if not e[0]>a[0]+25 or e[1]!=a[1] or d[1]!=c[1] or d[0]<=c[0]+25:
            continue
        if not (16<c[1]-a[1]<45 and 4<a[1]-b[1]<90 and 0<c[0]-b[0]<42 and 0<a[0]-b[0]<42):
            continue
        return True
    return False


def run():
    q,_=existing()
    found={}
    for k,p in q.items():
        assert allowed(p)
        g=read(p)
        ids=[n for n,(s,t) in enumerate(zip(g["strokes"],g["medians"],strict=True),1)if possible(s,t)]
        if ids:
            found[k]=dict(strokes=ids,source=str(p),source_sha256=sha(p.read_bytes()))
    write(TARGET/"structural.json",found)
    print(len(q),len(found),"".join(found))


if __name__=="__main__":
    run()
