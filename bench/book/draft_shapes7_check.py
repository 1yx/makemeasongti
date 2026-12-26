"""Re-read every deposited candidate and show the resulting pen frames."""
from draft_shapes7 import OUT,BOOK,read,write,digest,latest,file_key
from draft_shapes_plates import load_source
from draft_shapes4_plates import frame
from draft_shapes3_plates import poly,axis,shape,parse,D,R,B,LIGHT,to_png
from shapely.ops import unary_union
from shapely.geometry import LineString
from draft_ownership_publish import delta,sha


def check():
    cards=read(OUT/"records.json")
    source=read(OUT/"queue.json")
    q={k:source[k]for k,z in cards.items() if z["changed"]}
    active=latest(q)
    panels=[]
    result={}
    for k,z in q.items():
        record=cards[k]
        assert sha(active[k])==record["glyph_sha256"]
        assert z["source_glyph_sha256"]==record["source_sha256"]
        current=read(active[k])
        old=load_source(k,z)
        raw=read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
        def body(g):
            return unary_union([shape(parse(s))for s in g["strokes"]])
        moved=body(old).symmetric_difference(body(current)).area
        boundaries=[]
        for i in record["strokes"]:
            p=shape(parse(current["strokes"][i-1]))
            m=LineString(current["medians"][i-1])
            assert p.geom_type=="Polygon" and m.is_simple and m.difference(p).length<.01
            boundaries.append((i,round(m.difference(p).length,6)))
        result[k]=dict(sha256=sha(active[k]),union_shift=moved,axes=boundaries,
              display_delta=delta(raw,current["strokes"]))
        for i in record["changed_paths"]:
            before=old["strokes"][i-1]
            after=current["strokes"][i-1]
            x=0
            y=124*len(panels)
            line=current["medians"][i-1]
            cells=[poly(raw,D),poly(before,D),poly(after,D),poly(raw,LIGHT)+poly(after,R)+axis(line,"#ce962b",7)]
            for stop in range(i-1,min(i+2,len(current["strokes"]))):
                cells.append("".join(poly(s,D)for s in current["strokes"][:stop]))
            heads=["原字","原笔","新笔","中线"]+[f"写到{n}笔"for n in range(i-1,i+2)]
            row=[f'<text x="0" y="{y+58}" font-size="17" fill="{R}">{k} {i}</text>']
            for n,v in enumerate(cells):
                row.append(frame(55+106*n,y+19,100,100,v))
                row.append(f'<text x="{58+106*n}" y="{y+14}" font-size="12">{heads[n]}</text>')
            panels.append("".join(row))
    to_png(str(OUT/"plates/after"),panels,805,124*len(panels))
    write(OUT/"check.json",result)
    print("current",len(result),"max shift",max(z["union_shift"]for z in result.values()),
          "display",sum(any(z["display_delta"])for z in result.values()),"plates",len(panels))


if __name__=="__main__":
    check()
