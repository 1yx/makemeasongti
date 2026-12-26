"""Enumerate source contour opportunities for adjoining stroke heads."""
from bench.book.review_ragged import existing,allowed,card,read,sha,ROOT,write
from bench.book.review_more_joins import shoulder_groups,reversed_cut

TARGET=ROOT/"review19"

def run():
    TARGET.mkdir(exist_ok=True,parents=True)
    files,_=existing()
    found={}
    label="全表查找相接笔肩原弧"
    card(len(files),0,"".join(files),label=label,prior=1538)
    for z,(k,path)in enumerate(files.items(),1):
        assert allowed(path)
        g=read(path)
        strokes=g["strokes"]
        hints=[]
        for n,u in enumerate(strokes,1):
            for a,b,c,d,_,_ in shoulder_groups(u):
                for j,v in enumerate(strokes,1):
                    if n!=j and next(reversed_cut(v,a,b),None):
                        hints.append(dict(strokes=[n,j],contacts=[a,b,c,d]))
        if hints:
            found[k]=dict(source=str(path),source_sha256=sha(path.read_bytes()),contacts=hints)
        if z%400==0:
            card(len(files),z,k,label=label,prior=1538)
    card(len(files),len(files),"".join(found),"done",label,1538)
    write(TARGET/"shoulders.json",found)
    print(len(files),len(found),"".join(found),flush=True)

if __name__=="__main__":
    run()
