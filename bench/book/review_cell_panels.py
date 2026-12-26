"""Summarise distinct display examples at CSS 100px, four origins."""
from bench.book.review_full_check import ROOT,TARGET,read,write
from bench.book import review_turn_boards as boards


def peak(t,k):
    return max(u[k] for u in t["phases"])


def summary():
    parts=read(TARGET/"pieces.json")
    saved=read(TARGET/"canvas-pieces.json")
    table={(k,t["stroke"]):t["squares"]for k,r in parts.items()for t in r["details"]if t["squares"]}
    assert table=={(v["key"],v["stroke"]):v["squares"]for v in saved}
    groups={}
    panel={}
    for key,count in (("away_peak",20),("peak",30),("total",16)):
        ranks=sorted(saved,key=lambda row:-peak(row,key))
        choices=[v for v in ranks[:count]if peak(v,key)>0]
        groups[key]=dict(maximum=peak(ranks[0],key),affected=sum(peak(v,key)>0 for v in saved),
                            samples=[(t["key"],t["stroke"])for t in choices])
        for item in choices:
            k=item["key"]
            n=item["stroke"]
            t=max(item["phases"],key=lambda z:z[key])
            px,py=t["where"if key=="away_peak"else"highest"]
            dx=t["offset"]
            point=[round((px+.5-dx)*10.24,3),round((90-py-.5+dx)*10.24,3)]
            panel.setdefault((k,n),dict(stroke=n,position=point,kind="方格边界",extent_px=t["peak"],
                                        channel=key,phase=dx,units=item["squares"]))
    write(TARGET/"subpath-summary.json",dict(strokes=len(saved),glyphs=len(parts),phases=[0,.25,.5,.75],
        max_samples=len(panel),regions=groups,units="peak 和 away_peak 是单像素的不透明度差。total 是各像素的不透明度差之和。",
        detail="同一笔的主轮廓与全部子轮廓在相同画布上复画。away_peak 要求主轮廓在该像素及周围8像素全透明。这些观察只用于定位原稿。"))
    boards.PLATES=TARGET/"plates"
    boards.render("subpaths",[(k,v)for (k,_),v in panel.items()],parts)
    print(len(panel),[s for s in groups["away_peak"]["samples"]])


if __name__=="__main__":
    summary()
