"""Separate stroke-style variants for round-ended rising strokes.

Only produce comparison copies. These files are never selected as a final
candidate by the replay scripts or used as acceptance evidence.
"""
from pathlib import Path
import json
import numpy as np
from shapely.geometry import LineString

from bench.book.review_axis import TARGET
from bench.book.review_evidence import poly, read, sha, ROOT
from bench.book.review_board import emit


def round_rise(path):
    """Build a bottom-to-tip route with the short left spur left out of its axis."""
    p=poly(path)
    l,b,r,t=p.bounds
    rows=np.linspace(b+3,t-5,85)
    cuts=[p.intersection(LineString([(l-1,y),(r+1,y)])).bounds for y in rows]
    mid=np.array([(a+c)/2 for a,_,c,_ in cuts])
    width=np.array([c-a for a,_,c,_ in cuts])
    # The left spur appears as a local outlier in a strip of adjacent scan lines.
    typical=np.array([np.median(width[max(0,i-7):i+8]) for i in range(len(rows))])
    mid+=np.maximum(0,width-typical*1.08)/2
    xs=np.convolve(np.pad(mid,2,mode="edge"),np.array([1,2,3,2,1])/9,"valid")
    output=[[round(float(np.clip(x,a+.1,c-.1)),3),round(float(y),3)]
            for x,y,(a,_,c,_) in zip(xs,rows,cuts,strict=True)]
    if not p.covers(LineString(output)):
        raise ValueError("比较稿中线出界")
    return output


def main():
    q=read(TARGET/"queue.json")
    data=read(TARGET/"profile.json")
    folder=TARGET/"alternatives"
    folder.mkdir(exist_ok=True)
    views=[]
    notes={}
    for k in q["rows"]:
        for profile in data[k]:
            if not (profile["name"]=="提" and profile["back_y"]>180):
                continue
            i=profile["stroke"]
            file=TARGET/f"glyphs/{k}.json"
            g=read(file)
            views.append((k,g,[i],"原稿"))
            g=read(file)
            g["medians"][i-1]=round_rise(g["strokes"][i-1])
            views.append((k,g,[i],"圆头直提"))
            raw=json.dumps(g,ensure_ascii=False,separators=(",",":")).encode()
            (folder/f"{k}.json").write_bytes(raw)
            notes[k]=dict(stroke=i,original=sha(file.read_bytes()),alternative=sha(raw),
                          basis="原稿沿左侧入口下行至圆头后向右上提。比较稿从圆头下端直接向右上提，起点不同，轮廓、笔序和收笔方向不变。",
                          outside=LineString(g["medians"][i-1]).difference(poly(g["strokes"][i-1])).length)
    (folder/"styles.json").write_text(json.dumps(notes,ensure_ascii=False,indent=1)+"\n")
    emit(views,"styles",folder)
    print("".join(notes))


if __name__=="__main__":
    main()
