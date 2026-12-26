"""Extract original GF 0023 stroke cells for side-by-side investigation.

Uses the printed table serial number to locate the glyph. The digit stream
from the PDF must match the actual TSV entry before cells are associated.
"""
from collections import defaultdict
from pathlib import Path
import csv
import json
import re
import subprocess
import cv2
import numpy as np

cv2.setNumThreads(1)
ROOT = Path("build/book_11062")
OUT = ROOT / "order2"
PDF = Path("../../vendor/standards/gf-0023-2020.pdf")
STANDARD = Path("../../vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv")


def read(p):
    return json.loads(p.read_bytes())


def rows(selected=None):
    with STANDARD.open(encoding="utf-8-sig") as f:
        table = list(csv.DictReader(f, delimiter="\t"))
    wanted = {row["总表序号"].zfill(4):row["汉字"] for row in table
              if selected is None or row["汉字"] in selected}
    pages = (ROOT/"official.html").read_text().split("<page ")[1:]
    for n, page in enumerate(pages, 1):
        if n < 9:
            continue
        coords = re.findall(r'<word xMin="(.*?)" yMin="(.*?)" xMax="(.*?)" yMax="(.*?)">(.*?)</word>', page)
        words = [((float(x)+float(xx))/2,(float(y)+float(yy))/2,t) for x,y,xx,yy,t in coords]
        for col in (0, 1):
            dx = 215.4*col
            serial = sorted((y,t) for x,y,t in words if re.fullmatch(r'\d{4}',t) and abs(x-dx-241)<6 and 140<y<743)
            digits = [(x,y,t) for x,y,t in words if 119<x-dx<218 and 145<y<743 and t in "12345" and len(t)==1]
            for _, index in serial:
                if index not in wanted:
                    continue
                k = wanted[index]
                line = sorted((round(y,1),round(x,1),t) for x,y,t in digits
                              if min(serial,key=lambda e:abs(e[0]+8-y))[1]==index)
                expected = table[int(index)-1]["笔顺码（1横2竖3撇4点/捺5折）"]
                if not line or "".join(v[2] for v in line) != expected:
                    raise ValueError("原页与规范笔顺码不符 "+k)
                yield k, n, line


def main():
    directory = OUT/"gf"
    directory.mkdir(exist_ok=True, parents=True)
    queue = read(OUT/"queue.json")
    by_page = defaultdict(dict)
    for k, page, line in rows(queue):
        by_page[page][k] = line
    manifest = {}
    for n, page in sorted(by_page.items()):
        pending = [k for k in page if not (directory/f"{k}.png").exists()]
        if pending:
            raw = subprocess.check_output(["pdftoppm","-f",str(n),"-singlefile","-r","288",str(PDF)])
            img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        for k, line in page.items():
            manifest[k] = dict(page=n, slots=line)
            if k not in pending:
                continue
            cells = []
            for y, x, _ in line:
                u,v=round(x*4),round(y*4)
                cells.append(img[v-102:v+18,u-28:u+32])
            ok = cv2.imwrite(str(directory/f"{k}.png"), np.concatenate(cells, axis=1))
            if not ok:
                raise OSError("无法写入规范原图 "+k)
    if queue.keys() != manifest.keys():
        raise ValueError("规范原图缺失")
    (OUT/"gf.json").write_text(json.dumps(manifest, ensure_ascii=False))
    print(len(manifest), len(by_page))


if __name__ == "__main__":
    main()
