"""Replay independent versioned editing data. Never revise a machine verdict.

Values are explicit edits of the source paths, in the font's y-up coordinates.
e.g. "2b 4[100,10,205,180]" takes the second largest component of stroke 2
plus the part of stroke 4 inside a crop. @ denotes the native ink, without
relying on any old assignment. A crop with >2 points denotes a polygon.
Each endpoint is aligned with source edges unless prefixed with !.
"""
from draft_candidates import BOOK, OUT, DATA, ROOT, source, read, save, stage, qa_run
from engine.outlines import parse,shape
from shapely.geometry import box,Polygon,Point,LineString
from shapely.ops import unary_union
import shapely as sh
import numpy as np
import argparse,json,hashlib,re

def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def pieces(g):
    return sorted((p for p in sh.get_parts(g) if p.geom_type=="Polygon" and p.area>.001), key=lambda p:-p.area)


def outline(g):
    return " ".join("M "+" L ".join("%.10g %.10g"%(x,y) for x,y in list(ring.coords)[:-1])+" Z"
                    for p in pieces(g) for ring in [p.exterior,*p.interiors])


def tidy(g):
    # The input rings are rounded to ten significant digits. Keep the original
    # Bezier sample coordinates whenever possible.
    v=pieces(g)
    if not v:return Polygon()
    if len(v)==1:return v[0]
    return unary_union(v)


class Edit:
    def __init__(self,k,cut):
        self.k=k
        self.d=cut
        self.names=cut['names']
        self.raw=read(DATA/f'font-inputs/{ord(k):x}.json')['path']
        self.ink=shape(parse(self.raw))
        self.base=[shape(parse(s)) for s in cut['review_outlines']]
        self.originals=[s for s in cut['review_outlines']]
        self.tools=unary_union(self.base)
        self.attr={}
        self.corners=[]
        for g in [*self.base,self.ink]:
            for p in pieces(g):
                for r in [p.exterior,*p.interiors]:
                    self.corners.extend(r.simplify(.4).coords)
        self.pts=np.array(self.corners)
        self.arcs={}
        for p in pieces(self.ink):
            for r in [p.exterior,*p.interiors]:
                for a,b in zip(r.coords,list(r.coords)[1:]):
                    for j in (0,1):
                        if abs(a[j]-b[j])<.001 and abs(a[1-j]-b[1-j])>10:
                            self.arcs.setdefault(j,[]).append(a[j])
        self.changed=set()

    def axis(self,q,j):
        if q.startswith('!'):return float(q[1:])
        x=float(q)
        for pts in (np.asarray(self.arcs.get(j,[])),self.pts[:,j]):
            if not len(pts):continue
            diff=abs(pts-x)
            if diff.min()<.61:return pts[diff.argmin()]
        return x

    def vertex(self,x,y):
        if x.startswith('!') or y.startswith('!'):return self.axis(x,0),self.axis(y,1)
        v=np.array([float(x),float(y)])
        ds=np.linalg.norm(self.pts-v,axis=1)
        return self.pts[ds.argmin()] if ds.min()<1.05 else (self.axis(x,0),self.axis(y,1))

    def crop(self,text):
        coords=text.split(',')
        if len(coords)==4:return box(*(self.axis(q,i%2) for i,q in enumerate(coords)))
        pts=[self.vertex(x,y) for x,y in zip(coords[::2],coords[1::2],strict=True)]
        poly=Polygon(pts)
        if not poly.is_valid:raise ValueError((self.k,text,"invalid crop"))
        return poly

    def term(self,t):
        m=re.fullmatch(r'(@|\$\w+|\d+[a-z]?)(?:\[([^\]]+)\])?([a-z]?)',t)
        if not m:raise ValueError((self.k,t))
        key,scope,letter=m.groups()
        if key=='@':g=self.tools
        elif key[0]=='$':g=self.attr[key[1:]]
        else:
            i=int(key.rstrip('abcdefghijklmno'))-1
            g=self.base[i]
            if key[-1].isalpha():g=pieces(g)[ord(key[-1])-97]
        if scope:g=tidy(g.intersection(self.crop(scope)))
        if letter:g=pieces(g)[ord(letter)-97]
        return g

    def expr(self,text):
        add=[];sub=[]
        for t in text.split():
            if t.startswith('-'):sub.append(self.term(t[1:]))
            else:add.append(self.term(t))
        g=tidy(unary_union(add))
        if sub:g=tidy(g.difference(unary_union(sub)))
        return g

    def apply(self,edits):
        final=self.base.copy()
        for key,text in edits.items():
            if key[0]=='$':self.attr[key[1:]]=self.expr(text);continue
            i=int(key)-1
            final[i]=self.expr(text)
            self.changed.add(i)
        self.final=final
        self.cleanup()
        return self

    def cleanup(self):
        """Remove detached cutting dust; return its ink only across a shared side."""
        for i in self.changed:
            parts=pieces(self.final[i])
            if len(parts)>1 and sum(p.area for p in parts[1:])<160:
                self.final[i]=parts[0]
            g=self.final[i]
            if g.geom_type=="Polygon" and g.interiors:
                # Edges of old draft strokes are individually rounded. An
                # internal ring below 1e-4 font units² is numerical noise.
                self.final[i]=Polygon(g.exterior,[r for r in g.interiors if Polygon(r).area>1e-4])
        missing=tidy(self.tools.difference(unary_union(self.final)))
        for p in pieces(missing):
            if p.area>200:continue
            options=[]
            for i in self.changed:
                g=self.final[i]
                length=p.boundary.intersection(g.boundary).length
                if length<.05:continue
                h=tidy(g.union(p))
                if h.geom_type=='Polygon' and not h.interiors:
                    options.append((length,i,h))
            if options:
                _,i,h=max(options)
                self.final[i]=h

    def inspect(self):
        union=unary_union(self.final)
        missing=tidy(self.tools.difference(union))
        empty=[i+1 for i,g in enumerate(self.final) if g.is_empty or g.geom_type!='Polygon' or g.interiors]
        return empty,missing

    def report(self):
        empty,missing=self.inspect()
        print(self.k,'空断',empty,'缺',round(missing.area,1),self.bounds(missing)[:150],
              '重叠',[(i+1,j+1,round(x))for i,g in enumerate(self.final) if not g.is_empty for j,p in enumerate(self.final[:i]) if not p.is_empty and (x:=g.intersection(p).area)>.42*min(g.area,p.area)])
        for i in empty:
            print(i,self.bounds(self.final[i-1]))
        return self

    @staticmethod
    def bounds(g):
        return ';'.join('%s:%g'%(','.join(str(round(z,1)) for z in p.bounds),round(p.area,1)) for p in pieces(g) if p.area>.1)

    def paths(self):
        return [outline(g) if i in self.changed else self.originals[i] for i,g in enumerate(self.final)]


def bind():
    src=source()
    result={}
    for k,p in src.items():
        f=p/f"detail/{k}.json"
        result[k]=dict(detail=digest(f),font=digest(DATA/f"font-inputs/{ord(k):x}.json"))
    file=OUT/"bound.json"
    old=read(file) if file.exists() else {}
    if any(result.get(k)!=v for k,v in old.items()):raise ValueError("冻结草稿变化")
    if old!=result:save(file,result)


def edits():
    return read(OUT/"edits.json") if (OUT/"edits.json").exists() else {}


def item(k,rows):
    d=read(source()[k]/f'detail/{k}.json')
    return Edit(k,d).apply(rows[k]["edit"])


def export(chars,folder,evidence=True):
    bind()
    rows=edits()
    for k in chars:
        obj=item(k,rows)
        d=obj.d
        obj.report()
        paths=obj.paths()
        guides=d['guides'].copy()
        for i in obj.changed:
            if obj.final[i].is_empty:continue
            old=np.asarray(guides[i],dtype=float)
            if len(old)<2:continue
            lo,hi=np.asarray(obj.final[i].bounds).reshape(2,2)
            size=hi-lo
            span=np.ptp(old,axis=0)
            # The donor guide is only a rough directional prior. Translate and
            # scale its occupied box to the corrected ink, never stretch a
            # nearly-flat dimension to the whole serif height.
            center=(old.min(axis=0)+old.max(axis=0))*.5
            scale=np.where(span<.2*size,1,.9*size/np.maximum(span,1))
            guides[i]=((old-center)*scale+(lo+hi)*.5).tolist()
        for ns,pts in rows[k].get("guide",{}).items():
            guides[int(ns)-1]=pts
        stage(OUT/folder,k,d,paths,guides,dict(origin='local-edit',record=rows[k],source=read(OUT/'bound.json')[k]))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument('chars')
    p.add_argument('--folder',default='edit')
    p.add_argument('--run',action='store_true')
    args=p.parse_args()
    keys=''.join(edits()) if args.chars=='all' else args.chars
    export(keys,args.folder)
    if args.run:qa_run(OUT/args.folder,keys)
