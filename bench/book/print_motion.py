"""Observe which part of each pen appears first in a public writing example.

Use only time-separated changes of ink in an external reference. Never
choose the direction, class, or numbering by matching it to a Song draft.
A pen revealed in a single frame has spatial but no temporal evidence.
"""
from pathlib import Path
from hashlib import sha256
from collections import Counter
import json
import math
import numpy as np
import cv2

from bench.book.independent import read,save
from bench.book.kage import digest

FOLDER=Path("external/printed")


def record(file):
    movie=cv2.VideoCapture(str(file))
    records=[]
    frames=[]
    try:
        while movie.isOpened():
            ok,frame=movie.read()
            if not ok:
                break
            if frame.shape!=(300,300,3):
                raise ValueError("参考画布大小不同")
            b,g,r=cv2.split(frame)
            red=(r>180)&(b<155)&(g<160)
            if np.count_nonzero(red)<8:
                if frames:
                    records.append(frames)
                    frames=[]
            else:
                frames.append(red)
    finally:
        movie.release()
    if frames:
        records.append(frames)
    return records


def moments(mask):
    y,x=np.where(mask)
    return np.stack((x,y),axis=1).astype(float)


def observation(frames):
    used=np.zeros_like(frames[0])
    blocks=[]
    for i,mask in enumerate(frames):
        points=moments(mask&~used)
        used|=mask
        if len(points)>8:
            blocks.append((i,points))
    if not blocks:
        raise ValueError("无可辨色块")
    pts=moments(used)
    center=pts.mean(axis=0)
    vals,vecs=np.linalg.eigh(np.cov(pts.T))
    dominant=vecs[:,-1]
    ratio=vals[-1]/max(vals[0],1)
    project=(pts-center)@dominant
    axis=[center+dominant*a for a in np.quantile(project,[.04,.96])]
    return dict(count=len(frames),times=[i for i,p in blocks],
                points=[p.mean(axis=0).round(3).tolist() for i,p in blocks],
                areas=[len(p) for i,p in blocks],area=len(pts),
                marks=[*center.round(3).tolist(),*pts.min(axis=0).tolist(),*pts.max(axis=0).tolist()],
                ratio=round(float(ratio),3),axis=np.round(axis,3).tolist())


def prepare(filename):
    sources=read(FOLDER/filename)
    rows={}
    errors={}
    for k,r in sources.items():
        if not r.get("file"):
            errors[k]=r.get("status")
            continue
        src=Path(r["file"])
        if (src.stem!=f"u{ord(k):x}" or digest(src)!=r["sha256"]):
            raise ValueError("参考文件版本或字头不同")
        try:
            strokes=[observation(frames)for frames in record(src)]
            if not strokes:
                raise ValueError("未观察到新墨")
            rows[k]=dict(strokes=strokes,url=r["url"],sha256=r["sha256"])
        except ValueError as e:
            errors[k]=str(e)
    save(FOLDER/"readings.json",dict(rows=rows,errors=errors,sources=digest(FOLDER/filename),
                                    interpreter=digest(Path(__file__))))
    print(len(rows),Counter(errors.values()),"".join(errors))


if __name__=="__main__":
    prepare("observation-sources.json")
