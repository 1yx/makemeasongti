"""Assemble printed Annex C rows and isolated stroke evidence, without deciding a verdict."""

import cv2
import numpy as np
from pathlib import Path
from order_roll import BOOK, digest, lookup, read, save
from order_sheet import layers, paths


def collect():
    root = BOOK / "order4"
    annex = read(BOOK / "annex-c.json")
    names, inventory, author, positions = lookup()
    if digest(Path(annex["source"])) != annex["pdf_sha256"]:
        raise ValueError("附录 C 文件指纹变动")
    rows, scans, cells = {}, [], []
    notes_file = root / "annex-notes.json"
    notes = read(notes_file) if notes_file.exists() else {}
    for directory in ("order3", "order4"):
        for k, entry in read(BOOK / directory / "records.json").items():
            row = annex["rows"].get(k)
            code = inventory[k]["official"] or author[k]
            if not row or row["code"] == code:
                continue
            source = BOOK / directory / f"glyphs/{k}.json" if entry["changed"] else Path(entry["source"])
            if digest(source) != entry["draft_sha256"]:
                raise ValueError("稿件已变化 " + k)
            doc = read(source)
            ids = [i for i, (a,b) in enumerate(zip(code, row["code"], strict=True),1) if a != b]
            traces = []
            for i in ids:
                line = doc["medians"][i-1]
                pen, part, _ = names[k]["sequence"][i-1]
                traces.append(dict(stroke=i, name=pen, component=part, start=line[0], end=line[-1],
                                   authored=code[i-1], annex=row["code"][i-1],
                                   mark=positions[k]["marks"][i-1] if k in positions else None))
            page = cv2.imread(f"build/reading/annex-c/page-{row['page']-1:03}.png",0)
            x=112+484*(row["column"]-1)
            y=round(row["y"])
            scans.append(page[y-24:y+27,x:x+503])
            rows[k]=dict(table_row=len(scans),group=directory,source=str(source),sha256=digest(source),
                         author=author.get(k),gf=inventory[k]["official"],gf_page=positions.get(k,{}).get("page"),
                         gb=row,strokes=traces,annex_sha256=annex["pdf_sha256"],
                         basis=notes.get(k))
            native=read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
            top=(len(scans)-1)*102
            cells.append(paths(f'<path d="{native}" fill="#dadada"/>'+layers(doc,ids),0,top))
            cells.append(paths(layers(doc,range(1,len(doc["medians"])+1)),105,top))
            print(k,ids,code,row["code"])
    cv2.imwrite(str(root/"annex-comparison.png"),cv2.resize(np.vstack(scans),None,fx=2,fy=2))
    (root/"annex-ink.svg").write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="206" height="{len(scans)*102}"><rect width="100%" height="100%" fill="white"/>'+"".join(cells)+"</svg>")
    save(root/"annex-evidence.json",rows)


if __name__ == "__main__":
    collect()
