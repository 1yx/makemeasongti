"""Read the native stroke and references independently in pen order for local inspection."""
from math import ceil,hypot
from draft_shapes8 import OUT,load_source,read,write,ref,file_key
from draft_shapes6_panels import frame,axis,poly,label,D,R,B,LIGHT,to_png
from engine.outlines import shape,parse


def vector(m):
    p,q=m[0],m[-1]
    return [round(q[0]-p[0],3),round(q[1]-p[1],3)]


def relative(m):
    lengths=[hypot(b[0]-a[0],b[1]-a[1])for a,b in zip(m,m[1:])]
    length=sum(lengths)
    assert length>0
    quarter=[]
    j=0
    done=0
    last=m[0]
    for i in range(1,5):
        at=length*i/4
        while j+1<len(lengths) and done+lengths[j]<at:
            done+=lengths[j]
            j+=1
        a,b=m[j:j+2]
        t=min(1,(at-done)/max(lengths[j],1e-6))
        point=[u+t*(v-u) for u,v in zip(a,b)]
        quarter.append(vector([last,point]))
        last=point
    return dict(quarters=quarter,overall=vector(m))


def path_cell(x,y,w,h,p,m,background=""):
    l,b,r,t=shape(parse(p)).bounds
    scale=min((w-21)/max(r-l,1),(h-16)/max(t-b,1))
    return frame(x,y,w,h,background+poly(p,D)+axis(m,"#ffb94d",2.3/scale),
                 (l+r)/2,(b+t)/2,scale)


def layout(k,z,name):
    s,raw=ref(k,z,OUT)
    g=load_source(k,z)
    ext=s["examples"]
    cols=5
    w,h=312,151
    rows=ceil(z["count"]/cols)
    header=27
    cells=[label(6,18,k+"  原字及笔位 100 px   放大中线红起绿止   右栏同笔数参照 "+"/".join(
       t for t,e in ext.items()if len(e["medians"])==z["count"]),D,15)]
    ink=poly(raw,LIGHT)
    active={}
    for i,(p,m,tag)in enumerate(zip(g["strokes"],g["medians"],z["sequence"],strict=True)):
        x=w*(i%cols)
        y=h*(i//cols)+header
        cells.append(f'<g transform="translate({x} {y})">')
        cells.append(label(2,13,f"{i+1} {tag}   Δ{vector(m)}",D,13))
        cells.append(frame(0,23,100,100,ink+poly(p,R)))
        cells.append(path_cell(102,16,138,130,p,m,ink))
        active[i+1]=relative(m)
        j=0
        for source,e in ext.items():
            if len(e["medians"])!=z["count"]:continue
            cells.append(path_cell(242,15+j*65,68,64,e["strokes"][i],e["medians"][i]))
            j+=1
        cells.append("</g>")
    to_png(str(OUT/f"plates/{name}"),cells,w*cols,header+h*rows)
    return dict(source_sha256=z["source_glyph_sha256"],sheet=f"plates/{name}.png",active=active,
       external={t:[relative(m)for m in e["medians"]]for t,e in ext.items()},
       primitive={i+1:relative(t[-1])for i,t in enumerate(s["kage"]["segments"]) if len(t[-1])>1})


if __name__=="__main__":
    q=read(OUT/"queue.json")
    directions={}
    for n,(k,z)in enumerate(q.items(),1):
        directions[k]=layout(k,z,f"directions{n}")
        print(k,n,flush=True)
    write(OUT/"directions.json",directions)
