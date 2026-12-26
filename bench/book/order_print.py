"""Find facsimile table rows for an independent review of source differences.

The PDF text layer only locates candidate rows. Both printed identifier
columns and the visible stroke digits are checked on the preserved scans.
Appendix B lists strokes OUTSIDE the indexing radical. Appendix C lists
the whole character. Never substitute one field for the other.
"""
from argparse import ArgumentParser
from collections import defaultdict
from pathlib import Path
from functools import lru_cache
import re
import subprocess
import xml.etree.ElementTree as ET

import cv2
import numpy as np

from order_witness import BOOK, digest, read, save, file_key


ROOT = BOOK/"order10"
QUEUE = ROOT/"queue.json"
READING = Path("build/reading")
BASE = Path("../../vendor/standards")
PDF_B = BASE/"gbt-25741-2010-annex-b.pdf"


def normalize(s):
    return re.sub("[^0-9A-F]", "", s.upper().translate(str.maketrans("OIL","011")))


def table_index():
    text = (READING/"gbt-25741-2010-annex-b.txt").read_text()
    lines = defaultdict(set)
    for n, page in enumerate(text.split("\f"), 1):
        for line in page.splitlines():
            key = normalize(line)
            for i in range(0,len(key)-3):
                lines[key[i:i+4]].add(n)
    return lines


@lru_cache(maxsize=24)
def text_rows(page):
    opts = ["-f",str(page),"-l",str(page),"-bbox"]
    xml = subprocess.check_output(["pdftotext", *opts, str(PDF_B), "-"])
    top = ET.fromstring(xml).find(".//{*}page")
    sx, sy = 1245/float(top.attrib["width"]), 1761/float(top.attrib["height"])
    output = []
    for col in (1,2):
        dx = (col-1)*483.5
        items = []
        for word in top.findall(".//{*}word"):
            x = sx*(float(word.attrib["xMin"])+float(word.attrib["xMax"]))/2-dx
            y = sy*(float(word.attrib["yMin"])+float(word.attrib["yMax"]))/2
            if 480 < x < 620 and 240 < y < 1600:
                items.append((y,x,normalize(word.text or "")))
        items.sort()
        groups = []
        for y,x,s in items:
            if not groups or abs(groups[-1][0][0]-y)>7:
                groups.append([])
            groups[-1].append((y,x,s))
        for group in groups:
            y = float(np.median([a for a,b,s in group]))
            line = "".join(c for a,b,c in sorted(group,key=lambda p:p[1]))
            output.append((col,y,line))
    return output


def shortlist(index, gb, uid):
    # Search using either identifier. Common confusions of a single OCR
    # digit remain visible in the record, even when both printed codes match.
    candidates = set(index[gb[:4]])|set(index[uid[:4]])|set(index[uid[1:]])
    target = gb+uid
    rows = []
    for page in sorted(candidates):
        for col,y,text in text_rows(page):
            penalty = abs(len(text)-len(target)) + sum(a!=b for a,b in zip(text,target))
            if penalty <= 1:
                rows.append((penalty,page,col,y,text))
    if not rows:
        raise ValueError("附录B未定位 "+target)
    rows.sort()
    if len(rows)>1 and rows[0][0]==rows[1][0]:
        raise ValueError("附录 B 代码有多个候选 "+str(rows))
    return rows[0]


def runs(signal):
    hit = np.flatnonzero(signal)
    return [int(round((g[0]+g[-1])/2)) for g in np.split(hit,np.where(np.diff(hit)>1)[0]+1) if len(g)]


def load_page(section,page):
    if section=="C":
        path = READING/"annex-c"/f"page-{page-1:03d}.png"
    else:
        prefix = ROOT/"plates"/f"b{page}"
        prefix.parent.mkdir(exist_ok=True)
        path = prefix.with_name(prefix.name+"-000.png")
        if not path.exists():
            subprocess.run(["pdfimages","-f",str(page),"-l",str(page),"-png",
                            str(PDF_B), str(prefix)],check=True)
    image = cv2.imread(str(path),cv2.IMREAD_GRAYSCALE)
    if image.shape[1] not in (1245,1248):
        raise ValueError("原页尺寸改变 "+str(path))
    return image, str(path), digest(path)


def capture(key, section, page, col, y):
    image, path, fingerprint = load_page(section,page)
    shift = round(483.5*(col-1))+(1 if image.shape[1]==1248 else 0)
    x = 135+shift
    lines = runs((image[:,x:x+480]<175).sum(1)>285)
    up, down = max(a for a in lines if a<y), min(a for a in lines if a>y)
    if down-up < 24 or down-up>114:
        raise ValueError("缺少表格线 "+key+" "+section+" "+str([up,down,y]))
    row = sum(1 for a in lines if a<=up)-1
    left, right = x, x+492
    top, bottom = up-3, down+4
    img = image[top:bottom,left:right]
    filename = ROOT/"scans"/(file_key(key)+"-"+section+".png")
    filename.parent.mkdir(exist_ok=True)
    if not cv2.imwrite(str(filename),img):
        raise ValueError("无法写入扫描行 "+key)
    return dict(pdf_page=page, printed_page=page+(8 if section=="B" else 310),
                column=col, row=row, xyxy=[left,top,right,bottom],
                full_scan=path, full_sha256=fingerprint,
                image=str(filename), image_sha256=digest(filename))


def collect(keys):
    annex = read(BOOK/"annex-c.json")
    if digest(Path(annex["source"])) != annex["pdf_sha256"]:
        raise ValueError("附录 C 已变动")
    rows = read(READING/"codes-full.json")
    by_column = defaultdict(list)
    for row in rows:
        by_column[(row["page"],row["side"])].append(row["serial"])
    index = table_index()
    filename = ROOT/"scans.json"
    output = read(filename) if filename.exists() else {}
    for key in keys:
        ident = annex["rows"][key]
        row = rows[ident["serial"]-1]
        if row["match"]["dual"]!=key or ident["code"]!=row["code"]:
            raise ValueError("附录 C 行号或笔顺码有变 "+key)
        c = capture(key,"C",ident["page"],ident["column"],ident["y"])
        c["serial"] = ident["serial"]
        c["row"] = by_column[(row["page"],row["side"])].index(row["serial"])+1
        c["transcript"] = row["code"]
        pen,p,col,y,ocr = shortlist(index,ident["gb"],ident["unicode"])
        b = capture(key,"B",p,col,y)
        b.update(text_layer=ocr, text_layer_distance=pen)
        output[key] = dict(gb=ident["gb"], unicode=ident["unicode"], B=b, C=c)
        print(key, p, col, b["row"], round(y), ocr, ident["code"], flush=True)
        save(filename,output)
    save(ROOT/"pdf.json",{"B":dict(path=str(PDF_B),sha256=digest(PDF_B)),
                          "C":dict(path=annex["source"],sha256=annex["pdf_sha256"])})


def proofs():
    reg = read(ROOT/"scans.json")
    for n,group in enumerate(read(QUEUE),1):
        cells = []
        for k in group:
            for section in ("B","C"):
                row = reg[k][section]
                block = cv2.imread(row["image"],cv2.IMREAD_GRAYSCALE)
                h,w = block.shape
                label = np.full((17,w),255,np.uint8)
                csv = f'U+{ord(k):04X}    {section}    pdf {row["pdf_page"]}    column {row["column"]}    row {row["row"]}'
                cv2.putText(label,csv,(5,13),cv2.FONT_HERSHEY_SIMPLEX,.4,0,1,cv2.LINE_AA)
                cells.extend([label,block])
        board = np.vstack(cells)
        folder = ROOT/f"batch{n:02d}"
        folder.mkdir(exist_ok=True)
        cv2.imwrite(str(folder/"print.png"),cv2.resize(board,None,fx=3,fy=3,interpolation=cv2.INTER_CUBIC))


if __name__=="__main__":
    ap = ArgumentParser(description=__doc__)
    ap.add_argument("--keys",default="")
    ap.add_argument("--proofs",action="store_true")
    opts=ap.parse_args()
    if not opts.proofs:
        collect(opts.keys or "".join(read(QUEUE)))
    proofs()
