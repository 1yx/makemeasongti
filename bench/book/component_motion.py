"""Independent handwriting references for components of G-source glyphs.

This module reads only external sources. A standalone pen shape is located
in the actual GlyphWiki rectangle of its component. The region is named by
the G entry in the published decomposition, not by a Song stroke label.
Printed sequences and red ink confirm placement, independent of the book.
"""
from collections import Counter,defaultdict
from functools import lru_cache
from pathlib import Path
from hashlib import sha256
import json
import unicodedata
import numpy as np

from bench.book.independent import read,save
from bench.book.bulk_quad import REFERENCE
from bench.book.kage_components import (setup,trace_node,apply_tree,flatten,box_center,
                                         ROOT,digest)
from bench.book.kage_order import on_paper


def norm(k):
    return unicodedata.normalize("NFKC",k or "")


def hand_types(axis):
    """Plausible large classes from independent handwritten movement.

    Test each long move in a bent pen. Mere agreement in the endpoints
    does not imply that a horizontal bar is a horizontal-turn stroke.
    """
    span=np.asarray(axis,dtype=float)
    x,y=span[-1]-span[0]
    w,h=np.ptp(span,axis=0)
    if max(w,h)<3:
        return ""
    length=np.linalg.norm(np.diff(span,axis=0),axis=1).sum()
    kinds=[]
    if x>0 and y>-.38*x and y<=2*x and length<=1.45*np.hypot(x,y):
        kinds.append("1")
    if y<0 and h>.85*w and w<h*.66 and min(span[:,1])<span[0,1]-h*.65:
        kinds.append("2")
    if x<0 and y<0 and length<1.55*np.hypot(x,y):
        kinds.append("3")
    if y<0 and length<1.65*np.hypot(x,y) and (x>-20 or max(w,h)<390):
        kinds.append("4")
    if ((length>1.10*np.hypot(x,y) and min(w,h)>24)
            or max(0,span[-1,1]-min(span[:,1]))>25
            or max(0,max(span[:,0])-span[-1,0])>35 and x>0):
        kinds.append("5")
    return "".join(kinds)


def ordered_hand(lines,code,paper=None):
    if not code or len(lines)!=len(code) or any(len(l)<2 for l in lines):
        return
    rows=[dict(axis=line,allowed=hand_types(line))for line in lines]
    if paper:
        result=on_paper(rows,code,*paper)
        if not result:
            return
        permutation,proof=result
    else:
        if not all(t in r["allowed"] for t,r in zip(code,rows)):
            return
        permutation=list(range(len(lines)))
        proof=dict(rule="独体楷体按码同序")
    return [lines[i]for i in permutation],dict(proof,permutation=[i+1 for i in permutation])


def project_axes(source,raw):
    dest=np.array([p for a,b,c,pts in flatten(raw)for p in pts])
    src=np.array([p for line in source for p in line])
    size=np.ptp(src,axis=0)
    target=np.ptp(dest,axis=0)
    if min(size)<10 or min(target)<8:
        return
    factor=target/size
    if max(factor)/min(factor)>6.5:
        return
    lo=src.min(axis=0)
    xy=dest.min(axis=0)
    result=[((np.asarray(line)-lo)*factor+xy).round(2).tolist()for line in source]
    return result,[*xy.round(2).tolist(),*dest.max(axis=0).round(2).tolist()]


def read_hand(names):
    result=defaultdict(list)
    for tag,f in REFERENCE:
        with f.open("rb") as stream:
            for line in stream:
                row=json.loads(line)
                k=row["character"]
                if k in names:
                    result[k].append((tag,row["medians"],sha256(line.strip()).hexdigest()))
    return result


def collapse(tree):
    while len(tree["children"])==1:
        tree=tree["children"][0]
    return tree


def rank_parts(nodes,op):
    if op not in ("⿰","⿱","⿲","⿳"):
        return list(nodes)
    axis=int(op in ("⿱","⿳"))
    positions=[box_center(t["raw"])[axis] for t in nodes]
    order=sorted(range(len(nodes)),key=positions.__getitem__)
    if any(positions[b]-positions[a]<24 for a,b in zip(order,order[1:])):
        return
    return [nodes[i]for i in order]


def merged(nodes):
    if len(nodes)==1:
        return nodes[0]
    return dict(char=None,key=None,raw=[t for node in nodes for t in node["raw"]],
                declared=None,children=nodes,meta=[])


def boundary(node,axis):
    a=[p[axis]for *_,pts in node["raw"]for p in pts]
    return min(a),max(a)


def subdivision(nodes,op,parts):
    """The font can draw a branch as several independent subglyphs.

    Recombine only across an unambiguous cut of the *external* boxes.
    Exact duplicate primitives used for extra weight have identical ink.
    """
    dense=[]
    for node in nodes:
        if not any(node["raw"]==other["raw"]for other in dense):
            dense.append(node)
    nodes=dense
    if len(nodes)==len(parts):
        return rank_parts(nodes,op)
    if len(parts)!=2 or len(nodes)<3:
        return
    if op not in ("⿰","⿱"):
        fixed=[t for t in nodes if norm(t["char"])==norm(parts[0])]
        if len(fixed)==1:
            return [fixed[0],merged([v for v in nodes if v is not fixed[0]])]
        return
    axis=int(op=="⿱")
    nodes=sorted(nodes,key=lambda t:box_center(t["raw"])[axis])
    solutions=[]
    for i in range(1,len(nodes)):
        a=merged(nodes[:i])
        b=merged(nodes[i:])
        low,mid=boundary(a,axis)
        end,high=boundary(b,axis)
        if min(mid-low,high-end)<18 or mid-end>18:
            continue
        named=sum(norm(t["char"])==norm(c)for t,c in zip([a,b],parts))
        solutions.append((named,end-mid,i,a,b))
    solutions.sort(reverse=True)
    if not solutions:
        return
    if len(solutions)>1 and (solutions[0][0]==solutions[1][0] and
                             solutions[0][1]-solutions[1][1]<15):
        return
    return list(solutions[0][-2:])


def read_ids(form):
    """Retain a nested operand as a single region of the reference."""
    def take(a):
        if a>=len(form):
            raise ValueError
        t=form[a]
        b=a+1
        if t=="{":
            b=form.index("}",a)+1
        elif 0x2ff0<=ord(t)<=0x2fff:
            n=3 if t in ("⿳","⿲")else 1 if t in ("⿾","⿿") else 2
            for _ in range(n):
                b=take(b)
        return b
    out=[]
    a=1
    try:
        while a<len(form):
            b=take(a)
            out.append(form[a:b])
            a=b
    except ValueError:
        return []
    return out


def arrange(tree,form,code,codes):
    """Resolve only ordered, distinct slots. No interleaving guessed here."""
    nodes=collapse(tree)["children"]
    if not nodes or len(nodes)<2 or not form:
        return
    op=form[0]
    simple=op in ("⿰","⿱","⿲","⿳","⿺","⿸","⿵","⿹")
    if not simple:
        return
    count=3 if op in ("⿲","⿳") else 2
    parts=read_ids(form)
    if len(parts)!=count:
        return
    nodes=subdivision(nodes,op,parts)
    if not nodes:
        return
    if op in ("⿺","⿸","⿵","⿹"):
        if norm(nodes[1]["char"])==norm(parts[0]) and norm(nodes[0]["char"])!=norm(parts[0]):
            nodes=nodes[::-1]
        if norm(nodes[0]["char"])!=norm(parts[0]):
            return
        first=codes.get(parts[0])
        if op=="⿺" and first and code.endswith(first) and not code.startswith(first):
            nodes=nodes[::-1]
            parts=parts[::-1]
    lens=[len(codes.get(c,""))for c in parts]
    if lens.count(0)>1:
        return
    if 0 in lens:
        lens[lens.index(0)]=len(code)-sum(lens)
    if sum(lens)!=len(code) or min(lens)<=0:
        return
    if op in ("⿹","⿵","⿸") and (inside:=codes.get(parts[1])):
        places=[i for i in range(len(code)-len(inside)+1) if code.startswith(inside,i)]
        if len(places)==1 and 0<places[0]<lens[0]:
            a=places[0]
            body=code[:a]+code[a+len(inside):]
            if codes.get(parts[0],body)!=body:
                return
            box1=boundary(nodes[0],0),boundary(nodes[0],1)
            center=box_center(nodes[1]["raw"])
            if all(lo<p<hi for (lo,hi),p in zip(box1,center)):
                return [(nodes[0],parts[0],body),(nodes[1],parts[1],inside)]
    offset=0
    chunks=[]
    for t,c,n in zip(nodes,parts,lens):
        entry=code[offset:offset+n]
        if norm(c)!=norm(t["char"]) and codes.get(c) and entry!=codes[c]:
            return
        chunks.append((t,c,entry))
        offset+=n
    return chunks


class Reader:
    def __init__(self):
        self.table,self.unpack,self.codes,self.pages=setup()
        parts=read("external/printed-components.json")
        self.partcodes={k:v["code"]for k,v in parts["components"].items()}
        self.partcodes.update(self.codes)
        self.forms=parts["ids"]
        self.hand=read_hand(self.partcodes)
        self.solo=read(ROOT/"ordered-regional.json")["rows"]

    @lru_cache(maxsize=20000)
    def sample(self,c,code,prefer_hand=False):
        if self.partcodes.get(c)!=code:
            return
        paper=self.pages.get(c)
        item=self.solo.get(c,{})
        if (not prefer_hand and paper and item.get("mapping",{}).get("page") and item.get("code")==code
                and len(item["axes"])==len(code)):
            return item["axes"],dict(source=item["source"],reading=item["mapping"])
        for name,lines,h in self.hand.get(c,()):
            if result:=ordered_hand(lines,code,paper):
                axes,method=result
                return axes,dict(source=name,hash=h,reading=method)
        if prefer_hand:
            return self.sample(c,code)

    def slot(self,node,c,code,prefer_hand):
        original=flatten(node["raw"])
        seq,log,mode=apply_tree(node,original,self.pages,code)
        c0=norm(node["char"])
        same=c0==norm(c)
        note=dict(component=c,glyph=node["key"],code=code)
        if mode and same and "page" in mode and not prefer_hand:
            return [r["axis"]for r in seq],dict(note,local=mode)
        sample=self.sample(c,code,prefer_hand)
        if sample:
            axes,detail=sample
            mapped=project_axes(axes,node["raw"])
            if mapped:
                moved,box=mapped
                return moved,dict(note,template=detail,box=box)
        if mode and (same or c not in self.partcodes):
            return [r["axis"]for r in seq],dict(note,local=mode)

    def tree(self,k):
        table=self.table
        return trace_node(table["targets"][k],table["source"],self.unpack,table["variants"],
                          self.forms,self.partcodes)

    def resolve(self,k,prefer_hand=False):
        code=self.codes[k]
        if norm(k)!=k and (res:=self.sample(norm(k),code,prefer_hand)):
            lines,proof=res
            return dict(rule="统一等价字的直接轨迹",source=self.table["targets"][k],
                        axes=lines,code=code,trace=[dict(component=norm(k),template=proof,code=code)])
        form=self.forms.get(k,"")
        tr=self.tree(k)
        blocks=arrange(tr,form,code,self.partcodes)
        if not blocks:
            return dict(reason="缺独立部件边界")
        axes=[]
        slots=[]
        for child,c,seq in blocks:
            proof=self.slot(child,c,seq,prefer_hand)
            if not proof:
                return dict(reason="缺独体笔形",component=c)
            a,b=proof
            axes+=a
            slots.append(b)
        assembled="".join(v[2]for v in blocks)
        if assembled!=code:
            if len(blocks)!=2 or form[0] not in ("⿹","⿵","⿸"):
                return dict(reason="部件笔序与规范冲突")
            outer,inner=blocks[0][2],blocks[1][2]
            places=[a for a in range(1,len(outer))if outer[:a]+inner+outer[a:]==code]
            if len(places)!=1:
                return dict(reason="内外笔序不确定")
            a=places[0]
            axes=axes[:a]+axes[len(outer):]+axes[a:len(outer)]
            slots[0]["interruption"]=a
        row=dict(rule="印刷部件与独体轨迹",code=code,source=tr["key"],form=form,trace=slots)
        if k in self.pages:
            comparison=on_paper([dict(axis=line,allowed=c)for line,c in zip(axes,code)],
                                code,*self.pages[k])
            if not comparison or comparison[0]!=list(range(len(code))):
                return dict(reason="整字红墨未确认")
            row["mapping"]=comparison[1]
        if not any("template" in t for t in slots):
            return dict(reason="无新增独体证据")
        return dict(row,axes=axes)


def main():
    reader=Reader()
    rows={}
    for k in reader.table["targets"]:
        try:
            match=reader.resolve(k)
            other=reader.resolve(k,True)
            if "axes" in match:
                row=dict(primary=match)
                if "axes" in other and other["axes"]!=match["axes"]:
                    row["secondary"]=other
            elif "axes" in other:
                row=dict(primary=other)
            else:
                row=match
        except (ValueError,KeyError,IndexError) as e:
            row=dict(reason="缺部件",explanation=str(e))
        rows[k]=row
    deps=[ROOT/"regional.json",ROOT/"ordered-regional.json",
          Path("external/printed-components.json"),*(f for _,f in REFERENCE)]
    save(ROOT/"component-motions.json",dict(archive=reader.table["archive"],
          sources={str(f):digest(f)for f in deps},
          interpreter=digest(Path(__file__)),rows=rows))
    print(Counter(r.get("reason")or "独立参照" for r in rows.values()))


if __name__=="__main__":
    main()
