"""Write inspectable four-way images for the independent comparison."""
from html import escape
from math import ceil
from order_sheet import PALETTE
from order_witness import OUT, INPUT, packet, read, digest
from order_silhouettes import red_masks
from base64 import b64encode
import cv2
import numpy as np


def label(x, y, value, size=11):
    return f'<text x="{x}" y="{y}" font-size="{size}" fill="#222">{escape(value)}</text>'


def graphic(x, lines, shapes=None, ids=(), ghost=None):
    body = [f'<g transform="translate({x} 106) scale(.09765625 -.09765625)">']
    if ghost:
        body.append(f'<path d="{ghost}" fill="#ddd"/>')
    for i, line in enumerate(lines, 1):
        focus = not ids or i in ids
        hue = PALETTE[(i-1) % len(PALETTE)] if focus else "#ddd"
        if shapes:
            body.append(f'<path d="{shapes[i-1]}" fill="{hue}" fill-opacity=".84"/>')
            if not focus:
                continue
        pts = " ".join(f"{a},{b}" for a,b in line)
        ink = "#191919" if shapes else hue
        width = 8 if shapes else 22
        a,b = line[0]
        body.append(f'<polyline points="{pts}" fill="none" stroke="{ink}" '
                    f'stroke-linecap="round" stroke-linejoin="round" stroke-width="{width}"/>')
        if focus:
            body.append(f'<circle cx="{a}" cy="{b}" r="12" fill="white" stroke="{ink}" stroke-width="5"/>')
    body.append('</g>')
    return "".join(body)


def proof(x, template, ids):
    masks,_ = red_masks(template)
    img = np.full((*masks.shape[1:],3), 255, np.uint8)
    img[masks.any(0)] = 220
    for i,m in enumerate(masks, 1):
        if not ids or i in ids:
            hue = bytes.fromhex(PALETTE[(i-1) % len(PALETTE)][1:])[::-1]
            img[m>0] = list(hue)
    data = b64encode(cv2.imencode(".png", img)[1]).decode("ascii")
    return f'<image x="{x}" y="18" width="100" height="100" href="data:image/png;base64,{data}"/>'


def card(k, doc, evidence, focus, regions):
    def short(name):
        return name.split("/")[-1] if "/" in name else "MMH"
    main = doc["ref"]
    song = doc["document"]
    ref = doc["examples"][main]
    ids = set()
    targets = set()
    pairs = []
    links = evidence["external"][main]["song"]
    for a in doc["alerts"]:
        for i in a["strokes"]:
            ids.add(i)
            if a.get("cited"):
                targets.add(a["cited"])
                pairs.append(str(i)+("↔" if a["axis"]=="direction" else "→")+str(a["cited"]))
    if not ids:
        for match in regions:
            left = match["song"]["strokes"]
            right = match["reference"]["strokes"]
            ids.update(range(left[0], left[1]+1))
            targets.update(range(right[0], right[1]+1))
            pairs.append(f'{left[0]}–{left[1]}/{right[0]}–{right[1]}')
        if not regions:
            ids = set(links["source_unmatched"])
            targets = set(links["target_unmatched"])
    if not focus:
        ids, targets = set(), set()
    other = next((name for name in doc["examples"] if name != main), None)
    cmp = doc["red"]
    base = "GF"+str(cmp["page"]) if cmp else ("对位" if doc["mapped"] else "原段")
    desc = label(2,12,f"{k}  宋{doc['count']} / {short(main)}{doc['ref_count']}",12)
    extra = short(other) if other else "原段" if cmp or doc["mapped"] else "原墨与中线"
    desc += label(204,12,base) + label(306,12,extra)
    desc += label(408,12,', '.join(pairs)[:17],10)
    row = graphic(0,song["medians"],song["strokes"],ids)
    row += graphic(102,ref["medians"],ref["strokes"],targets)
    segments = [s[3] for s in doc["kage"]["segments"]] if doc["kage"] else []
    if cmp:
        row += proof(204,cmp,ids)
    elif doc["mapped"]:
        row += graphic(204,doc["mapped"],ids=ids)
    else:
        row += graphic(204,segments)
    if other:
        alt = doc["examples"][other]
        row += graphic(306,alt["medians"],alt["strokes"])
    elif doc["mapped"] or cmp:
        row += graphic(306,segments)
    else:
        row += graphic(306,song["medians"],ids=ids,ghost=doc["ink"])
    row += label(408,36,"码 "+(doc["gf"] or doc["author"])[:14],10)
    row += label(408,50,(doc["gf"] or doc["author"])[14:],10)
    row += label(408,72,"S "+",".join(map(str, links["source_unmatched"]))[:16],10)
    row += label(408,88,"K "+",".join(map(str, links["target_unmatched"]))[:16],10)
    row += label(408,104,doc["mapped_by"] or "原字形片段",10)
    return desc+row


def sheet(n, keys):
    folder = OUT/f"batch{n:02d}"
    folder.mkdir(exist_ok=True)
    region_index = read(OUT/"regions.json") if (OUT/"regions.json").is_file() else {}
    for focus in (False,True):
        svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="1044" height="{ceil(len(keys)/2)*122}">',
               '<rect width="100%" height="100%" fill="white"/>']
        for j,k in enumerate(keys):
            p = packet(INPUT, k)
            geom = read(packet(OUT/"evidence", k))
            if geom["input_sha256"] != digest(p):
                raise ValueError("实样已更新 "+k)
            svg.append(f'<g transform="translate({j%2*522} {j//2*122})">')
            group = region_index.get(k)
            if group and group["input_sha256"] != geom["input_sha256"]:
                raise ValueError("笔段观察已过期 " + k)
            svg.append(card(k,read(p),geom,focus,group["regions"] if group else []))
            svg.append("</g>")
        svg.append("</svg>")
        (folder/("focus.svg" if focus else "full.svg")).write_text("".join(svg))
