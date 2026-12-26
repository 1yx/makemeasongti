"""Generate unscored alternatives for every deposited stroke in this queue."""
from draft_shapes7 import OUT,BOOK,file_key,read,write,digest
from draft_shapes_plates import load_source
from draft_shapes7_geometry import generate
from draft_shapes4_scan import sheet


def build(gen=generate,folder="alternatives",index="options",prefix="opt"):
    q=read(OUT/"queue.json")
    table=read(BOOK/"data/catalog.json")["characters"]
    output={}
    for k,row in q.items():
        if row.get("browser_modified"):
            post=read(BOOK/f"postflight/records/{file_key(k)}.json")
            assert post["complete"] and post["sha256"]==row["source_glyph_sha256"]
        g=load_source(k,row)
        labels=[v[0]for v in table[k]["sequence"]]
        for sites,alt in gen(g,labels):
            involved=sorted({z[r]for z in sites for r in ("owner","neighbor")})
            n=len(output.setdefault(k,[]))+1
            f=OUT/f"{folder}/u{ord(k):x}.{n}.json"
            write(f,alt)
            output[k].append(dict(file=str(f.relative_to(OUT)),strokes=involved,sites=sites,
                source_glyph_sha256=row["source_glyph_sha256"],glyph_sha256=digest(f.read_bytes())))
    write(OUT/f"{folder}.json",output)
    sheet(folder,index,prefix,q,root=OUT)
    panels=read(OUT/f"plates/{index}.json")
    for page in sorted({s["sheet"]for row in panels.values()for s in row}):
        print(page," ".join(k+" "+str(v["option"]) for k,t in panels.items()for v in t if v["sheet"]==page))
    print(sum(map(len,output.values())))


if __name__=="__main__":
    build()
