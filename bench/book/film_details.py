"""Recover a short corner that is absent from the mean of each movie frame.

A brief stroke can finish in two frames. The first frame's *whole* extent
and the spatial support of the next frame distinguish an elbow from an
oblique dot. No part of the submitted book is read.
"""
from pathlib import Path
import numpy as np

from bench.book.independent import read,save
from bench.book.kage import digest
from bench.book.print_motion import record,moments,FOLDER
from bench.book.movie_reading import to_em,read_pen,plausible


def corner(frames):
    if not 2<=len(frames)<=4:
        return
    first=moments(frames[0])
    last=moments(np.logical_or.reduce(frames[1:])&~frames[0])
    if min(len(first),len(last))<40:
        return
    x,y=np.ptp(first,axis=0)
    ax,ay=first.min(axis=0)
    bx,by=first.max(axis=0)
    lx,ly=last.min(axis=0)
    rx,ry=last.max(axis=0)
    if x>1.75*y and ry-by>.50*y and (last[:,0]>ax+x*.64).mean()>.70:
        # A long horizontal first mark is joined on its right by a
        # compact opening downwards. Use the core of the visible ink.
        high=first[first[:,0]<ax+.25*x].mean(axis=0)
        edge=first[first[:,0]>ax+.75*x].mean(axis=0)
        low=last[last[:,1]>ly+.67*(ry-ly)].mean(axis=0)
        if low[1]-edge[1]<10 or low[0]-edge[0]<-5:
            return
        return to_em([high,[low[0],edge[1]],low]),"先横后下行的新增墨区"
    if y>1.6*x and rx-bx>y and (last[:,1]>ay+y*.56).mean()>.65:
        high=first[first[:,1]<ay+.27*y].mean(axis=0)
        base=last[last[:,0]<lx+.4*(rx-lx)].mean(axis=0)
        right=last[last[:,0]>lx+.78*(rx-lx)].mean(axis=0)
        if base[1]-high[1]<8 or right[0]-base[0]<12:
            return
        return to_em([high,[high[0],base[1]],base,right]),"先竖后右行的新增墨区"


def prepare():
    frozen=read(FOLDER/"observed.json")["rows"]
    recordings=read(FOLDER/"readings.json")["rows"]
    sources=read(FOLDER/"observation-sources.json")
    inventory=read("input.json")
    authors=read("order-reference.json")["codes"]
    rows={}
    for k,sample in recordings.items():
        code=inventory[k]["official"]or authors[k]
        if len(sample["strokes"])!=len(code) or "axes"in frozen[k]:
            continue
        file=Path(sources[k]["file"])
        if sample["sha256"]!=digest(file):
            raise ValueError("动画文件已改变")
        frames=record(file)
        axes=[]
        notes=[]
        changed=[]
        for i,(t,item,events)in enumerate(zip(code,sample["strokes"],frames),1):
            reading=read_pen(item,t)
            if not reading or not plausible(reading[0],t):
                if t!="5" or not (reading:=corner(events)):
                    break
                changed.append(i)
            axis,note=reading
            axes.append(axis)
            notes.append(note)
        if len(axes)==len(code) and changed:
            rows[k]=dict(axes=axes,code=code,modes=notes,changes=changed,
                         url=sample["url"],sha256=sample["sha256"],rule="逐帧红墨并核查首帧转角")
    save(FOLDER/"corners.json",dict(rows=rows,interpreter=digest(Path(__file__)),
                                  readings=digest(FOLDER/"readings.json")))
    print(len(rows),"".join(rows))
