"""Show natural-size pen crossings and enlarged tips in a secondary sheet."""
from draft_shapes6 import OUT,read,write,load_source
from draft_shapes6_panels import ref,frame,poly,axis,D,R,LIGHT,label,to_png
from engine.outlines import shape,parse


def inspect():
    q=read(OUT/"current.json")
    groups=read(OUT/"hints.json")
    tasks=[(k,i)for d,k,i in groups["side_order"]]
    tasks.extend((k,i)for values in groups["groups"].values()for k,i in values)
    tasks.extend((k,i)for k,z in q.items()for i in z.get("superseded_strokes",[]))
    tasks.extend((k,i+1)for k,z in q.items()for i,t in enumerate(z["sequence"])if t=="竖弯钩")
    unique=list(dict.fromkeys(tasks))
    items={}
    for j in range(0,len(unique),28):
        part=unique[j:j+28]
        panels=[]
        name=f"tips{j//28+1}"
        for n,(k,i)in enumerate(part):
            z=q[k]
            g=load_source(k,z)
            _,raw=ref(k,z)
            s=g["strokes"][i-1]
            m=g["medians"][i-1]
            body=poly(s,D)+axis(m,"#e7b052",8)
            a,b,c,d=shape(parse(s)).bounds
            scale=135/max(c-a,d-b,46.)
            x=n%4*418
            y=n//4*188
            h=f"{k}  {i} {z['sequence'][i-1]}"
            panels.extend([label(x+4,y+14,h,R,14),frame(x,y+37,100,100,poly(raw,D)),
                frame(x+101,y+37,100,100,poly(raw,LIGHT)+body),frame(x+202,y+3,210,178,
                poly(raw,LIGHT)+poly(s,D)+axis(m,"#f4b346",1.65/scale),
                cx=(a+c)/2,cy=(d+b)/2,scale=scale)])
        to_png(str(OUT/f"plates/{name}"),panels,1672,188*((len(part)+3)//4))
        items[name]=part
    write(OUT/"plates/tips.json",items)
    print("zoom",len(unique))


if __name__=="__main__":
    inspect()
