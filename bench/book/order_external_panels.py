"""Draw source-only audit cards and verify the archived input identities.

env DRAFT_REFERENCE_DIR=order14 PYTHONPATH=. .venv/bin/python -B \
    bench/book/order_external_panels.py
"""
from base64 import b64encode
from collections import Counter
from math import ceil
import os

import cv2
import numpy as np

os.environ.setdefault("DRAFT_REFERENCE_DIR","order14")

from bench.book.print_motion import record as animation
from draft_shapes9_plates import frame, text, axis, ink, png, PAL, D, LIGHT, direct, official_ink
from draft_shapes9 import OUT, external, file_key, read, write, sig, Path


def film(x,y,stages,background,num):
    if not num:
        return text(x+14,y+45,"分笔不同",11)
    a = np.full((*background.shape,3),252,np.uint8)
    a[background] = [222,224,226]
    for i,m in reversed(list(enumerate(stages[num-1]))):
        a[m] = [41,59,189] if not i else [143,110,12]
    enc = b64encode(cv2.imencode(".png",a)[1]).decode()
    return f'<image x="{x}" y="{y}" width="100" height="100" href="data:image/png;base64,{enc}"/>'


def check(g,o):
    k = g["char"]
    if k!=o["char"] or o["source_files_sha256"]!=sig(OUT/"sources.json"):
        raise ValueError("外部来源版本不符 "+k)
    if o["label_sha256"]!=sig(OUT/f"labels/{file_key(k)}.json"):
        raise ValueError("外部标注变更 "+k)
    for i,(line,s) in enumerate(zip(g["medians"],o["slots"],strict=True),1):
        source = external(s["char"])
        if i!=s["pen"] or s["slot"]<1:
            raise ValueError("样本缺位 "+k)
        if s["method"]=="GF 0023":
            if s["sha256"]!=sig(Path(s["file"])) or s["page"]!=source["red"]["page"]:
                raise ValueError("原页记录与笔位不符 "+k)
        else:
            sample = source["examples"][s["method"]]
            if any(s[n]!=sample[n] for n in ("line","sha256")) or s["file"]!=sample["path"]:
                raise ValueError("楷体记录与笔位不符 "+k)
            src = np.asarray(sample["medians"][s["slot"]-1])
            a,b = s["map"]
            if not np.allclose(src*a+b,line,atol=.00051,rtol=0):
                raise ValueError("样本坐标不可复算 "+k)


def sheet(k,q):
    g,o = direct(q)
    check(g,o)
    src = external(k)
    prim = src["kage"]["segments"]
    movie = src["animation"]
    stages = animation(movie["path"])
    background = np.concatenate([np.stack(t) for t in stages]).any(0)
    shadow = "".join(ink(p,LIGHT) for p in g["strokes"])
    raw = "".join(axis(p[-1],LIGHT,18,False) for p in prim)
    body = [text(12,22,f'{k}   {q["count"]} 笔    外部参考、样本、原始绘图段、动画',17),
            text(12,45,"红点为轨迹起笔，绿点为收笔。动画红色表示首帧，蓝色表示后续显墨。",12)]
    for pos,(s,p,line) in enumerate(zip(o["slots"],g["strokes"],g["medians"],strict=True)):
        x = 8 + pos%3*442
        y = 65 + pos//3*145
        donor = external(s["char"])
        title = f'{pos+1}  {s["char"]} {s["slot"]}   '
        if s["method"]=="GF 0023":
            title += f'GF 第{s["page"]}页'
            body.append(official_ink(s["char"],s["slot"]-1,x+97,y+11))
        else:
            sample = donor["examples"][s["method"]]
            title += s["method"]
            pic = "".join(ink(path,LIGHT) for path in sample["strokes"])
            body.append(frame(x+110,y+20,100,pic+ink(sample["strokes"][s["slot"]-1],D)))
        title += "  图元 " + "/".join(map(str,s["kage_segments"]))
        title += "  动画 " + str(s["animation_slot"] or "无同位笔")
        body.extend([text(x,y+10,title,12),
                     frame(x,y+20,100,shadow+ink(p,D)+axis(line,"#e6a637",9)),
                     frame(x+220,y+20,100,raw+"".join(axis(prim[n-1][-1],D,16,False)
                                                        for n in s["kage_segments"])),
                     film(x+330,y+20,stages,background,s["animation_slot"])])
    f=OUT/f"plates/external-{file_key(k)}"
    png(f,body,1332,70+ceil(q["count"]/3)*145)
    p=f.with_suffix(".png")
    return dict(path=str(p.relative_to(OUT)),sha256=sig(p),raw=q["sha256"])


def main():
    idx = read(OUT/"index.json")
    signatures = read(OUT/"sources.json")
    for f,h in signatures["files"].items():
        if sig(Path(f))!=h:
            raise ValueError("源文件变更 "+f)
    panels,report = [],{}
    methods = Counter()
    for n,(k,item) in enumerate(idx.items()):
        report[k] = sheet(k,item)
        g,o = direct(item)
        prim = external(k)["kage"]["segments"]
        methods.update(s["method"] for s in o["slots"])
        x,y = n%3*324,n//3*135
        panels.extend([text(x,y+16,f"{k}  {item['count']}笔    外部字形    轨迹    图元",13),
            frame(x,y+22,104,"".join(ink(p,D) for p in g["strokes"])),
            frame(x+106,y+22,104,"".join(axis(m,PAL[i%6],11) for i,m in enumerate(g["medians"]))),
            frame(x+212,y+22,104,"".join(axis(prim[j-1][-1],PAL[i%6],11,False)
                                         for i,s in enumerate(o["slots"]) for j in s["kage_segments"]))])
    png(OUT/"overview",panels,974,ceil(len(idx)/3)*135)
    write(OUT/"external-sheets.json",report)
    write(OUT/"summary.json",dict(index_sha256=sig(OUT/"index.json"),total=len(idx),
          pens=sum(methods.values()),methods=methods,external_sources=len(signatures["hashes"])))
    print(read(OUT/"summary.json"))


if __name__=="__main__":
    main()
