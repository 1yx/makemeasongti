"""Measured support for contacts on the selected corner sheets only."""
from draft_shapes2 import BOOK,OUT,read,write
from draft_shapes_plates import load_source
from draft_shapes2_seams import *
def support():
    q=read(OUT/"queue.json")
    todo=read(OUT/"corners.json")
    catalog=read(BOOK/"data/catalog.json")["characters"]
    rows={}
    for k,ids in todo.items():
        g=load_source(k,q[k])
        labels=[item[0] for item in catalog[k]["sequence"]]
        for i in (index-1 for index in ids):
            if labels[i] not in ("点","横折"):
                continue
            for j in (index-1 for index in ids):
                if i==j or labels[j] not in ("横折","横折钩"):
                    continue
                a,b=[shape(parse(g["strokes"][w])) for w in (i,j)]
                if a.distance(b)>1:
                    continue
                h=roof(b)
                if not h:
                    rows[k+"-"+str(i+1)]=dict(roof=False)
                    continue
                x,y,X,Y=a.bounds
                values=dict(roof=True,dot=labels[i]=="点",
                    b_below=round((h-y)/PX,2),b_above=round((Y-h)/PX,2),
                    b_distant=round((X-b.bounds[2])/PX,2),
                    w=round((X-x)/PX,2),axis=round((g["medians"][i][-1][1]-h)/PX,2),
                    fold_height=round((b.bounds[3]-h)/PX,2))
                if labels[i]=="点":
                    options=[]
                    for t in range(0,15):
                        cut=h+t*.5*PX
                        if cut>Y-.1 or cut<y+.1:
                            continue
                        sl=a.intersection(LineString([(x-1,cut),(X+1,cut)]))
                        chip=single(a.intersection(box(x-1,y-1,X+1,cut)))
                        options.append((t/2,round(sl.length/PX,2),round(chip.area/a.area,2) if chip is not None else -1,
                            int(transfer_possible(a,b,chip)) if chip is not None else -1))
                    values["cuts"]=options
                else:
                    values["bands"]=[tuple(round(z/PX,1)for z in (X-c,L-h,H-h)) for c,L,H in edges(a,True)]
                rows[k+"-"+str(i+1)]=values
    write(OUT/"supports.json",rows)
if __name__=="__main__":support()
