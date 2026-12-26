"""Read GB/T 25741–2010 Annex B from the independent printed columns.

Use the project interpreter from the repository root, with PYTHONPATH=.
Run bench/book/annex_b.py --prepare to unpack and read all 302 PDF plates,
or omit --prepare if the plates are already present. The optional --report
rebuilds the index from the frozen scans. The separate --verify command
checks the saved output against transcriptions and original excerpts.
The scan step reads all rows before any target character list is opened.
Serial cells provide digit templates. Hex labels come only from pairs of
mutually consistent identifiers in the OCR layer. Neither stroke codes nor
radicals from another source enter the reader.
"""
from argparse import ArgumentParser
from collections import defaultdict
import csv
from hashlib import sha256
import json
from pathlib import Path
import subprocess

import cv2
import numpy as np

from bench.book.annex_codes import (ALPHABET, boxes, gray, identifiers, norm,
                                    recognize, resolve, runs, score)


BOOK = Path("build/book_11062")
PDF = Path("../../vendor/standards/gbt-25741-2010-annex-b.pdf")
PAGE_COUNT = 302
ROW_COUNT = 27533
PITCH = 9.435
WRAP = 19
RADICALS=Path(__file__).with_name("annex_b_radicals.tsv")


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def save(path, value):
    temp = path.with_suffix(".writing")
    temp.write_text(json.dumps(value,ensure_ascii=False,allow_nan=False,separators=(",",":")))
    temp.replace(path)


def page(folder,n):
    path = folder/f"page-{n-1:03d}.png"
    img = cv2.imread(str(path),cv2.IMREAD_GRAYSCALE)
    if img is not None and img.shape==(1763,1248):
        img=straighten(img[:,1:1246])
    if img is None or img.shape[1]!=1245 or img.shape[0]<1761:
        raise ValueError("无法识别附录 B 原页 "+str(path))
    return img


def straighten(image):
    """Locate the scanned vertical rules, independent of the text."""
    expected=np.array([140.,189.5,220.5,265.,306.5,487.5,565.5,620.5,
                       623.5,673.,703.5,748.5,790.,971.,1049.,1103.5])
    ys=[]
    delta=[]
    for y in range(326,1531,120):
        columns=(image[y-42:y+42]<175).sum(0)
        lines=np.array([(a+b)/2 for a,b in runs(columns>54)])
        if len(lines)<8:
            continue
        offset=lines[np.argmin(abs(lines[:,None]-expected),axis=0)]-expected
        ys.append(y-880)
        delta.append(float(np.median(offset)))
    if len(ys)<4:
        raise ValueError("扫描页倾斜量不明")
    slope,dx=np.polyfit(ys,delta,1)
    matrix=cv2.getRotationMatrix2D((622,880),-np.degrees(np.arctan(slope)),1.)
    matrix[0,2]-=dx
    return cv2.warpAffine(image,matrix,(1245,1763),flags=cv2.INTER_CUBIC,borderValue=255)


def panels(image):
    # This table has variable-height wrapped rows interspersed throughout.
    # Identify the actual rules, never infer a row from its expected count.
    for side in (0,1):
        x=145+round(483.5*side)
        ink=(image[:,x:x+470]<175).sum(axis=1)
        lines=[(a+b)*.5 for a,b in runs(ink>285)]
        if len(lines)<3:
            continue
        # The scan sometimes clips just the bottom horizontal rule, with
        # the entire printed line intact. Require ink in the serial and
        # both identifier cells before looking for the ends of the rules.
        last=round(lines[-1])
        delta=round(483.5*side)
        tail=image[last+6:last+23]
        occupied=[int((tail[:,a+delta:b+delta]<160).sum())
                  for a,b in ((145,185),(490,563),(568,617))]
        if min(occupied)>18:
            edges=image[last+1:last+56]
            support=np.stack([(edges[:,x+delta-1:x+delta+2]<160).any(axis=1)
                              for x in (140,190,221,265,307,488,566,621)])
            endings=np.flatnonzero(support.sum(0)>=4)
            if len(endings) and endings[-1]>=22:
                lines.append(float(last+1+endings[-1]))
        yield side, lines[1:]


def region(side):
    # serial, radical, count, first code digit, GB 18030, GB 13000
    return np.array([165.0,232.0,285.5,311.65,526.5,592.55])+483.5*side


def page_index(folder, numbers):
    index=[]
    serial=1
    for n in numbers:
        image=page(folder,n)
        for side, lines in panels(image):
            if min(np.diff(lines))<21 or max(np.diff(lines))>120:
                raise ValueError(f"表格线需要复核 {n} 栏 {side+1} {lines}")
            for i,(a,b) in enumerate(zip(lines,lines[1:]),1):
                index.append(dict(page=n,serial=serial,column=side+1,row=i,limits=[a,b],
                                  y=(a+b)*.5+.6))
                serial+=1
    return index


def train(folder, index, text):
    labels=identifiers(text)
    parts=defaultdict(list)
    pages=defaultdict(list)
    for row in index:
        if (row["page"]-2)%5==0 or row["page"]==1:
            pages[row["page"]].append(row)
    for n,rows in pages.items():
        img=page(folder,n)
        for r in rows:
            x,_,_,_,gx,ux=region(r["column"]-1)
            serial=str(r["serial"])
            for digit, box in zip(serial,boxes(img,x,r["y"],len(serial))):
                parts[digit].append(box)
            if r["column"]==1 and r["serial"] in labels:
                gb,uid=labels[r["serial"]]
                # A line may contain only a readable right-hand pair. If
                # the first readable pair is actually in the other column,
                # do not train on unrelated letter shapes.
                pos=round(r["y"])
                extended=(img[pos-6:pos+7,round(gx)-37:round(gx)-24]<154).sum()>5
                if extended!=(len(gb)==8):
                    continue
                for chars,position in ((gb,gx),(uid,ux)):
                    for ch,cell in zip(chars,boxes(img,position,r["y"],len(chars))):
                        if ch in "ABCDEF":
                            parts[ch].append(cell)
    counts={k:len(parts[k]) for k in ALPHABET}
    if min(counts.values())<10:
        raise ValueError(f"十六进制参考格不够 {counts}")
    print("非笔顺样本",counts,flush=True)
    rng=np.random.default_rng(37)
    def clusters(samples):
        data=norm(gray(np.stack(samples))[:,1:-1,1:-1])
        # Filter OCR-labelled outliers before clustering. In particular a
        # merged A-F label must not become a prototype for a decimal digit.
        center=norm(np.median(data,axis=0,keepdims=True))[0]
        similarity=data@center
        data=data[similarity>=np.quantile(similarity,.03)]
        k=min(12,min(counts.values()))
        centers=data[rng.choice(len(data),k,replace=False)]
        for _ in range(12):
            assignment=(data@centers.T).argmax(axis=1)
            centers=norm(np.stack([data[assignment==j].mean(0) if np.any(assignment==j)
                                   else centers[j] for j in range(k)]))
        return centers
    return np.stack([clusters(parts[k]) for k in ALPHABET])


def strongest_grid(image,x,y,size,model,base=16,start=False,pitch=PITCH):
    candidates=[boxes(image,x+dx,y+dy,size,start,pitch) for dx in (0.,-.5,.5,1.,-1.)
                for dy in (0.,-1.,1.,-2.,2.)]
    values=score(np.concatenate(candidates),model,base).max(1).reshape(len(candidates),size)
    merit=values.mean(1)+.3*values.min(1)
    return candidates[int(merit.argmax())]


def fields(image, row, model):
    sx,rx,cx,dx,gx,ux = region(row["column"]-1)
    y=row["y"]
    serial=str(row["serial"])
    sample=boxes(image,sx,y,len(serial))
    printed=score(sample,model,10)
    expected=np.array([int(c)for c in serial])
    indices=np.arange(len(serial))
    if printed[indices,expected].min()<.87:
        offsets=(0.,-1.,1.,-2.,2.)
        options=[boxes(image,sx,y+dy,len(serial))for dy in offsets]
        quality=score(np.concatenate(options),model,10)
        matching=quality.reshape(len(offsets),len(serial),10)[:,indices,expected].mean(1)
        y+=offsets[int(matching.argmax())]
        row["y"]=y
    cy=round(y)
    sideink=image[cy-6:cy+7,round(cx)-8:round(cx)+9]
    count=2 if max((sideink[:,:4]<160).sum(),(sideink[:,-4:]<160).sum())>3 else 1
    extended=(image[cy-6:cy+7,round(gx)-37:round(gx)-24]<154).sum()>5
    radical=image[cy-12:cy+13,round(rx)-9:round(rx)+11]
    cells=dict(seq=boxes(image,sx,y,len(str(row["serial"]))),
               ct=boxes(image,cx,y,count),gb=boxes(image,gx,y,8 if extended else 4),
               cp=boxes(image,ux,y,5))
    for name,center,base in (("gb",gx,16),("cp",ux,16),("ct",cx,10)):
        if score(cells[name],model,base).max(1).min()<.86:
            cells[name]=strongest_grid(image,center,y,len(cells[name]),model,base)
    return cells,radical


def decode(rows, samples, model):
    dual=score(np.concatenate([r[k] for r in samples for k in ("gb","cp")]),model)
    off=0
    for i,r in enumerate(rows):
        right=off+len(samples[i]["gb"])
        r["match"]=resolve(dual[off:right],dual[right:right+5])
        off=right+5
    for name,pool in (("seq",ALPHABET[:10]),("ct",ALPHABET[:10]),("gb",ALPHABET),("cp",ALPHABET)):
        values,scores,margins=recognize(np.concatenate([r[name] for r in samples]),model,pool)
        offset=0
        for item,sample in zip(rows,samples,strict=True):
            right=offset+len(sample[name])
            item[name]="".join(values[offset:right])
            item[name+"_score"]=[round(float(scores[offset:right].min()),4),
                                 round(float(margins[offset:right].min()),4)]
            offset=right


def extract_codes(image,rows,model):
    blocks=[]
    for r in rows:
        _,_,_,x,_,_=region(r["column"]-1)
        a,b=r["limits"]
        count=int(r["ct"])
        # Long single-line codes use condensed setting. In a two-line
        # cell the same count can be set with 18 wider digits then two
        # remaining digits. These widths are layout, not stroke patterns.
        width=(count if b-a<40 and count in (20,21)
               else 18 if b-a>=40 and count==20 else WRAP)
        cells=min(max(1,count),width if b-a<40 else 3*width)
        r["count"]=count
        r["digits"]=cells
        lines=-(-cells//width)
        for j in range(lines):
            n=min(cells-j*width,width)
            y=r["y"]+(j-(lines-1)*.5)*24.9
            if lines>1 or width>WRAP:
                pitches={18:(9.76,9.8,9.85,9.9),20:(8.98,9.,9.02),
                         21:(8.49,8.53,8.57,8.61)}.get(width,(PITCH,))
                trials=[boxes(image,x+dx,y+dy,n,True,pitch)
                        for pitch in pitches for dx in (0.,-.5,.5,1.) for dy in (-2,-1,0,1,2)]
                match=score(np.concatenate(trials),model,6)
                quality=match.max(1).reshape(len(trials),n).mean(1)
                blocks.append(trials[quality.argmax()])
            else:
                grid=boxes(image,x,y,n,True,PITCH)
                if score(grid,model,6).max(1).min()<.82:
                    grid=strongest_grid(image,x,y,n,model,6,True)
                blocks.append(grid)
    glyphs,confidence,margin=recognize(np.concatenate(blocks),model,ALPHABET[:6])
    offset=0
    for r in rows:
        end=offset+r["digits"]
        r["code"]="".join(glyphs[offset:end])
        r["quality"]=[round(float(confidence[offset:end].min()),4),
                      round(float(margin[offset:end].min()),4)]
        offset=end


def scan(folder,index,model):
    pages=defaultdict(list)
    radical=[]
    for r in index:
        pages[r["page"]].append(r)
    for n,rows in pages.items():
        image=page(folder,n)
        samples=[]
        for row in rows:
            cells,raster=fields(image,row,model)
            samples.append(cells)
            radical.append(raster)
        decode(rows,samples,model)
        extract_codes(image,rows,model)
        if n%25==0:
            print("页",n,"末序号",rows[-1]["serial"],flush=True)
    print("扫描",len(index),"序号异文",sum(r["seq"]!=str(r["serial"])for r in index),
          "双码不确定",sum(not (r["match"] or {}).get("confident") for r in index),
          "部外零笔",sum(r["count"]==0 for r in index),
          "笔顺含零",sum("0" in r["code"] and r["count"]!=0 for r in index),flush=True)
    return np.stack(radical)


def read_radicals(rows, raster, labels):
    """Locate actual radical boundaries, then check their printed glyphs.

    Each group starts with one or more entries whose outside count AND
    outside code are zero. Appendix A supplies names, not row boundaries.
    Compare the radical cell with the median of its group and the two
    adjacent groups. Other unrelated radicals may look very similar at
    this resolution. They cannot move the boundary of a contiguous group.
    """
    with labels.open(encoding="utf-8-sig") as stream:
        names=list(csv.DictReader((line for line in stream if not line.startswith("#")),
                                  delimiter="\t"))
    starts=runs(np.array([r["count"]==0 and r["code"]=="0" for r in rows]))
    if not (len(starts)==len(names)==201 and starts[0][0]==0 and len(raster)==len(rows)):
        raise ValueError(f"部首分界须复核，读出 {len(starts)} 组")
    bounds=[(i,starts[n+1][0] if n+1<len(starts) else len(rows))
            for n,(i,_) in enumerate(starts)]
    ids=np.concatenate([np.full(b-a,i) for i,(a,b) in enumerate(bounds)])
    observed=gray(raster)
    prototypes=norm(np.stack([np.median(observed[a:b],axis=0)[3:22,1:19]for a,b in bounds]))
    comparisons=[]
    for offset in (-1,0,1):
        neighbours=ids+offset
        vectors=prototypes[np.clip(neighbours,0,len(names)-1)]
        sim=np.zeros(len(raster),np.float32)
        for dx in (-1,0,1):
            for dy in (-2,-1,0,1,2):
                samples=norm(observed[:,3+dy:22+dy,1+dx:19+dx])
                np.maximum(sim,np.einsum("ij,ij->i",samples,vectors),out=sim)
        sim[(neighbours<0)|(neighbours>=len(names))]=0.
        comparisons.append(sim)
    before,similarity,after=comparisons
    margins=similarity-np.maximum(before,after)
    output=[]
    for i, ((a,b),name) in enumerate(zip(bounds,names,strict=True),1):
        if int(name["radical_no"])!=i:
            raise ValueError("附录 A 部首次序不连续")
        refs=[dict(serial=r["serial"],unicode=r["cp"],gb=r["gb"])
              for r in rows[a:starts[i-1][1]+1]]
        output.append(dict(radical=name["radical"],radical_no=i,
                           source_page=int(name["pdf_page"]),first=a+1,last=b,
                           anchors=refs,weakest=round(float(similarity[a:b].min()),4)))
        for j in range(a,b):
            rows[j].update(radical=name["radical"],radical_no=i,
                           radical_score=round(float(similarity[j]),4),
                           radical_margin=round(float(margins[j]),4))
    return output


def character(text):
    try:
        return chr(int(text,16))
    except (ValueError,OverflowError):
        return None


def encoded(text):
    try:
        return bytes.fromhex(text).decode("gb18030")
    except (ValueError,UnicodeError):
        return None


def printable(row):
    """Preserve the literal pixels' readings even when the codes conflict."""
    flags=[]
    raw_gb,raw_u=row["gb"],row["cp"]
    by_gb=encoded(raw_gb)
    by_u=character(raw_u)
    dual=by_u is not None and by_u==by_gb
    match=row["match"]
    candidate=by_u
    if not dual:
        # A very small ambiguity between two plausible letter classifications
        # may have a joint OCR hypothesis. Only expose it as a flagged lead.
        if match and match["confident"] and match["loss"]<.03:
            candidate=match["dual"]
            flags.append("双码初读不一，留存联合识别候选")
        else:
            flags.append("印刷两码不符，按Unicode列索引")
    if not match or not match["confident"] or match["dual"]!=candidate:
        flags.append("双码联合识别不确定")
    if row["seq"]!=str(row["serial"]):
        flags.append("序号与原页行序不符")
    count=row["count"]
    code=row["code"]
    if (count==0 and code!="0") or (count and (count!=len(code) or set(code)-set("12345"))):
        flags.append("部外码与笔画数不符")
    if min(row["quality"][0],row["ct_score"][0])<.80 or row["quality"][1]<.02:
        flags.append("笔数或部外码印刷模糊")
    if row["radical_score"]<.72 or row["radical_margin"]<=0:
        flags.append("部首字形待对照")
    attrs=("serial","page","column","row","y","limits","radical","radical_no",
           "radical_score","radical_margin","count","code","quality")
    result={k:row[k] for k in attrs}
    result.update(printed_page=row["page"]+8,gb=raw_gb,unicode=raw_u,
                  gb_character=by_gb,unicode_character=by_u,dual=dual,
                  gb_quality=row["gb_score"],unicode_quality=row["cp_score"],
                  count_quality=row["ct_score"],confident=not flags,issues=flags)
    if flags:
        result["joint_candidate"]=match
    return candidate,result


def report(book,source,folder,root,labels=RADICALS):
    raw=root/"codes-b-full.json"
    cells=root/"radicals-full.npy"
    rows=read(raw)
    if [r["serial"] for r in rows]!=list(range(1,ROW_COUNT+1)):
        raise ValueError("附录 B 序号缺失")
    groups=read_radicals(rows,np.load(cells,allow_pickle=False),labels)
    # No project characters or stroke orders have been loaded to this point.
    all_rows={}
    issues=[]
    direct=0
    for r in rows:
        key,sample=printable(r)
        direct+=int(sample["dual"])
        if key and key in all_rows:
            raise ValueError(f"独立读表出现重复索引 {sample['unicode']}")
        if key:
            all_rows[key]=sample
        if not sample["confident"]:
            issues.append(sample)
    targets=list(read(book/"input.json"))
    subset={k:all_rows[k] for k in targets if k in all_rows}
    missing=[k for k in targets if k not in all_rows]
    uncertain=[k for k,sample in subset.items() if not sample["confident"]]
    provenance=dict(source=str(source),pdf_sha256=digest(source),
                    recognition=str(raw),recognition_sha256=digest(raw),
                    radical_labels=str(labels),radical_labels_sha256=digest(labels),
                    radical_crops_sha256=digest(cells),scan_dir=str(folder),
                    page_count=PAGE_COUNT,extracted=len(rows),dual=direct)
    coverage=dict(targets=len(targets),located=len(subset),missing=missing,
                  uncertain=uncertain,confident=len(subset)-len(uncertain))
    out=dict(**provenance,coverage=coverage,radicals=groups,
             issues=issues,rows=subset)
    save(book/"annex-b.json",out)
    print("附录 B 定位",len(subset),"待查",uncertain,"表外",len(missing),
          "全表双码相同",direct,"全表待查",len(issues),flush=True)


def verify(book):
    """Post-extraction cross-check. No page-reader or output mutation."""
    root=book/"order10"
    out=read(book/"annex-b.json")
    checks=[(Path(out["source"]),out["pdf_sha256"]),
            (Path(out["recognition"]),out["recognition_sha256"]),
            (Path(out["radical_labels"]),out["radical_labels_sha256"]),
            (root/"radicals-full.npy",out["radical_crops_sha256"])]
    if not all(digest(path)==expected for path,expected in checks):
        raise ValueError("核查依据已更新")
    sources=read(root/"scans.json")
    readings=read(root/"readings.json")
    rows=out["rows"]
    for key,annotation in readings.items():
        raw=sources[key]["B"]
        row=rows[key]
        if digest(Path(raw["image"]))!=annotation["b_image_sha256"]:
            raise ValueError(f"原行扫描更新 {key}")
        seen=(raw["pdf_page"],raw["column"],raw["row"],annotation["b_serial"],
              annotation["b_code"],annotation["radical_label"])
        measured=tuple(row[field] for field in ("page","column","row","serial","code","radical"))
        if seen!=measured:
            raise ValueError(f"独立转录差异 {key} {seen} {measured}")
    targets=set(read(book/"input.json"))
    coverage=out["coverage"]
    if targets-set(rows)!=set(coverage["missing"]) or set(rows)-targets:
        raise ValueError("输入范围变化")
    for k,r in rows.items():
        if not r["confident"]:
            if not r["issues"] or k not in coverage["uncertain"]:
                raise ValueError(f"未标注的不确定行 {k}")
            continue
        if k!=chr(int(r["unicode"],16)) or k.encode("gb18030").hex().upper()!=r["gb"]:
            raise ValueError(f"编码列复核不符 {k}")
        if (r["code"]!="0" if not r["count"] else
                len(r["code"])!=r["count"] or set(r["code"])-set("12345")):
            raise ValueError(f"笔数与部外码冲突 {k}")
    print("独立转录",len(readings),"双码与笔数",coverage["confident"],
          "待核查",coverage["uncertain"],"无行",len(coverage["missing"]))


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("--book",type=Path,default=BOOK)
    parser.add_argument("--source",type=Path,default=PDF)
    parser.add_argument("--limit",type=int,default=PAGE_COUNT)
    parser.add_argument("--prepare",action="store_true")
    parser.add_argument("--report",action="store_true",
                        help="仅以原页识别数据和部首墨迹重建报告")
    parser.add_argument("--verify",action="store_true",
                        help="只读核对已有的原图、逐行转录、双码与部外笔数")
    args=parser.parse_args()
    if args.verify:
        verify(args.book)
        return
    root=args.book/"order10"
    folder=root/"annex-b"
    folder.mkdir(parents=True,exist_ok=True)
    if args.report:
        report(args.book,args.source,folder,root)
        return
    if args.prepare:
        subprocess.run(["pdfimages","-png",str(args.source),str(folder/"page")],check=True)
    rows=page_index(folder,range(1,args.limit+1))
    if args.limit==PAGE_COUNT and len(rows)!=ROW_COUNT:
        raise ValueError(f"附录 B 页行总数需复核 {len(rows)}")
    source=subprocess.check_output(["pdftotext","-r","150","-x","137","-y","0",
        "-W","485","-H","1761","-layout",str(args.source),"-"],text=True)
    model=train(folder,rows,source)
    raster=scan(folder,rows,model)
    label="full" if args.limit==PAGE_COUNT else "sample"
    np.save(root/f"radicals-{label}.npy",raster)
    save(root/f"codes-b-{label}.json",rows)
    if args.limit==PAGE_COUNT:
        report(args.book,args.source,folder,root)


if __name__=="__main__":
    main()
