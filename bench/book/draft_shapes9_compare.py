"""Compare locked external packets with existing allowed Song versions.

External construction does not import this module. Comparison writes only
a read-only observation packet and side-by-side pictures, never candidates.
"""
import math
from draft_shapes9 import OUT,BOOK,read,write,file_key,sig
from draft_shapes9_plates import png,text,ink,axis,frame,D,R,B,LIGHT,direct
from draft_shapes2_rebase import latest,ROOT
from draft_ownership_publish import delta
from shapely.geometry import LineString
from engine.outlines import shape,parse


def vector(m):
    return [round(m[-1][i]-m[0][i],3)for i in (0,1)]


def plate(k,z,raw,actual):
    witness,notes=direct(z)
    n=z["count"]
    title=f'{k}  U+{ord(k):04X}    {n} 笔    {z["code"]}   左侧当前稿，右侧已锁定的外部参照。红起绿止。'
    body=[text(2,17,title,16),frame(4,24,100,ink(raw,D))]
    for i,g in enumerate((actual,witness)):
        dark="".join(ink(p,D)for p in g["strokes"])
        gray="".join(ink(p,LIGHT)for p in g["strokes"])
        body.extend([frame(120+i*116,24,100,dark),f'<defs><g id="g{i}">'+gray+'</g></defs>'])
    pairs=[]
    for i,(p,m,q,s,t)in enumerate(zip(actual["strokes"],actual["medians"],witness["strokes"],witness["medians"],notes["slots"],strict=True)):
        xx=(i%5)*292
        yy=142+(i//5)*172
        cells=[text(0,13,f"{i+1}   {t['char']} {t['slot']}   稿 {vector(m)}  参 {vector(s)}",11)]
        for j,(a,b)in enumerate([(p,m),(q,s)]):
            cells.append(frame(j*144,18,141,f'<use href="#g{j}"/>'+ink(a,D)+axis(b,"#ffb441",11)))
        body.append(f'<g transform="translate({xx} {yy})">'+"".join(cells)+"</g>")
        poly=shape(parse(p))
        line=LineString(m)
        pairs.append(dict(pen=i+1,source_vector=vector(m),reference_vector=vector(s),
             source_outside=round(line.difference(poly).length,4),simple=bool(line.is_simple)))
    f=OUT/f"crosscheck/compare-{file_key(k)}"
    png(f,body,1460,142+172*math.ceil(n/5))
    return dict(sheet=str(f.with_suffix(".png").relative_to(OUT)),sheet_sha256=sig(f.with_suffix(".png")),
                strokes=pairs,display_delta=list(delta(raw,actual["strokes"])))


def compare():
    bundle=read(OUT/"bundle.json")
    assert sig(OUT/"index.json")==bundle["index_sha256"]
    assert sig(OUT/"sources.json")==bundle["sources_sha256"]
    q=read(OUT/"index.json")
    current=latest(q)
    deferred={}
    notes={}
    for k,z in q.items():
        p=current.get(k)
        if not p or "repairs"in p.parts or not p.is_relative_to(ROOT):
            deferred[k]="不属于本轮可读稿件，交给主流程"
            continue
        h=sig(p)
        g=read(p)
        post=BOOK/f"postflight/records/{file_key(k)}.json"
        b=read(post)if post.is_file()else {}
        modified=b.get("sha256")==h and b.get("unchanged")is False
        if modified and not b.get("complete"):
            deferred[k]="浏览器改稿待完成"
            continue
        assert g["char"]==k
        if len(g["strokes"])!=len(g["medians"])or len(g["medians"])!=z["count"]:
            deferred[k]="笔数分歧"
            continue
        font=BOOK/f"data/font-inputs/{ord(k):x}.json"
        pic=plate(k,z,read(font)["path"],g)
        notes[k]=dict(source=str(p.relative_to(ROOT)),source_sha256=h,source_font_sha256=sig(font),
             external=z,bundle_sha256=sig(OUT/"bundle.json"),browser_modified=modified,**pic)
        print(k,p.parents[1].name,pic["display_delta"],len(pic["strokes"]))
    write(OUT/"crosscheck.json",notes)
    write(OUT/"deferred.json",deferred)
    print("total",len(notes),"deferred",len(deferred))


if __name__=="__main__":
    compare()
