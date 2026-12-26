"""Photographic checks of ink position, native turns and direction.

Run collect, measure, sheet, publish --through N. Alerts select an inspection
queue only. The independent measurements read original ink and individual
paths, never assignment costs, candidate scores or repair logs. Annotation
rows carry observations, not pass/fail verdicts.
"""
from argparse import ArgumentParser
from base64 import b64decode
from collections import Counter, defaultdict
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
import subprocess

import cv2
import numpy as np
from shapely.geometry import LineString
from shapely.ops import unary_union

from engine.outlines import parse, shape
from order_silhouettes import (MARGIN, pen_measure, red_masks, polygon_masks,
                               axes_masks, mm, point)
from order_witness import BOOK, read, save, packet, digest, external
from order_witness_sheet import graphic, proof, label


ROOT = BOOK / "order9"
QUEUE = ROOT / "queue.json"
LEDGER = ROOT / "records.json"
SCALE = 100/1024


def progress(status="working", keys=""):
    serial = "".join(read(QUEUE))
    rows = read(LEDGER) if LEDGER.exists() else {}
    if not set(rows) <= set(serial) or status == "done" and set(rows) != set(serial):
        raise ValueError("进度与记录不符")
    prior = sum(len(read(BOOK/f"order{i}/records.json")) for i in range(3, 9))
    info = dict(stage="逐笔复核", task="笔轴转折与结构独立复核",
                upstream="原稿、官方逐笔图和黑体实样", prior_extra=prior, phase="verify",
                released=len(serial), total=len(serial), done=len(rows),
                changed=sum(x["changed"] for x in rows.values()), status=status,
                keys=keys[:8] or "".join(k for k in serial if k not in rows)[:8])
    save(BOOK/"agents/order.json", info)
    print(info, flush=True)


def input_file(k):
    return packet(ROOT/"input", k)


def evidence_file(k):
    return packet(ROOT/"evidence", k)


def collect(requested, report_progress=True):
    items, stages = {}, defaultdict(list)
    catalog = read(BOOK/"data/catalog.json")["characters"]
    for k, src in read(BOOK/"manifest.json").items():
        if requested and k not in requested:
            continue
        witness = packet(BOOK/"witnesses", k)
        w = read(witness)
        flags = [dict(kind=a["kind"], strokes=a["strokes"]) for a in w["issues"]
                 if a["kind"] in ("四象限structure", "笔轴与笔类冲突")]
        if not flags:
            continue
        ids = sorted({i for a in flags for i in a["strokes"]})
        structure = any(a["kind"] == "四象限structure" for a in flags)
        names = [p[0] for p in catalog[k]["sequence"]]
        hook = any(names[i-1] == "竖钩" for i in ids)
        stage = 0 if hook else 1 if structure else 2 if w["norm"].get("page") else 3
        stages[stage].append(k)
        items[k] = dict(flags=flags, focus=ids, names=names, source=src,
                        source_sha256=digest(Path(src)), witness_sha256=digest(witness),
                        witness_source=w["sha256"])
    if not requested:
        groups = ["".join(stages[n][j:j+10]) for n in sorted(stages)
                  for j in range(0, len(stages[n]), 10)]
        if LEDGER.exists() and groups != read(QUEUE):
            raise ValueError("已记录批次，请用 --keys 更新特定稿件")
        save(QUEUE, groups)
    elif set(requested) != set(items):
        raise ValueError("重查字已不在警示清单")
    heiti = json.loads(subprocess.check_output(["node", "engine/heiti.mjs", "".join(items)]))
    examples = external(items)
    gf = read(BOOK/"input.json")
    author = read(BOOK/"order-reference.json")["codes"]
    annex = read(BOOK/"annex-c.json")["rows"]
    raws = read(BOOK/"external/kage/segments.json")["rows"]
    font_scan = read(BOOK/"order/font_all.json")
    red = {}
    for page in (BOOK/"visible-standard").glob("*.json"):
        red.update({k: v for k,v in read(page).items() if k in items})
    for k, row in items.items():
        path = input_file(k)
        src = Path(row["source"])
        g = read(src)
        if g["char"] != k or digest(src) != row["source_sha256"]:
            raise ValueError("原稿有变 " + k)
        if not len(g["strokes"]) == len(g["medians"]) == len(row["names"]):
            raise ValueError("本稿笔数有异 " + k)
        native = BOOK/f"data/font-inputs/{ord(k):x}.json"
        row.update(document=g, ink=read(native)["path"], native_sha256=digest(native),
                   heiti=heiti[k], heiti_sha256=sha256(b64decode(heiti[k])).hexdigest(),
                   gf=gf[k]["official"], red=red.get(k), annex=annex[k],
                   author=author.get(k), kage=raws.get(k), examples=examples[k],
                   font_scan=font_scan.get(k))
        if bool(row["gf"]) != (k in red):
            raise ValueError("原版逐笔红墨缺失 " + k)
        if path.exists() and read(path) != row:
            save(ROOT/"history"/(digest(path)+".json"), read(path))
        save(path, row)
    print(len(items), "GF", len(red), "楷", sum(bool(x) for x in examples.values()))
    if report_progress:
        progress()


def local_vector(coords):
    """Native, y-up units. Retain point extrema and the full simplified trace."""
    line = LineString(coords)
    arr = np.array(coords, dtype=float)
    low = int(np.argmin(arr[:, 1]))
    extrema = {}
    for name, i in (("left", arr[:, 0].argmin()), ("right", arr[:, 0].argmax()),
                    ("top", arr[:, 1].argmax()), ("bottom", low)):
        extrema[name] = dict(index=int(i), xy=point(arr[i]))
    sections = [point(line.interpolate(t, normalized=True).coords[0])
                for t in (.0, .25, .5, .75, 1.)]
    return dict(start=point(arr[0]), end=point(arr[-1]), extrema=extrema,
                quartiles=sections, vector=point(arr[-1]-arr[0]),
                to_low=point(arr[low]-arr[0]), from_low=point(arr[-1]-arr[low]),
                vertices=[point(p) for p in line.simplify(3.5).coords])


def profile(mask):
    """Occupied row extents at four heights, plus the centroid of each half."""
    yy, xx = np.where(mask)
    top = int(yy.min())
    height = int(yy.max())-top
    samples = {}
    for t in (.1, .35, .65, .9):
        y = top+round(height*t)
        xs = xx[yy == y]
        if len(xs):
            samples[str(t)] = [int(xs.min())-MARGIN, y-MARGIN, int(xs.max())-MARGIN]
    halves = []
    for m in (yy <= top+height/2, yy > top+height/2):
        halves.append(point([xx[m].mean()-MARGIN, yy[m].mean()-MARGIN]) if m.any() else None)
    return dict(widths=samples, halves=halves)


def observations(masks, box, lines=None):
    out = []
    for i, mask in enumerate(masks):
        line = lines[i] if lines is not None else None
        p = pen_measure(mask, line, box)
        p.update(profile(mask))
        if line:
            p["native"] = local_vector(line)
        out.append(p)
    return dict(frame=point(box), strokes=out)


def offsets(primary, other):
    """The furthest real ink site and its nearest opposite site at 100 pixels."""
    dist = cv2.distanceTransform((other == 0).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    active = np.argwhere(primary)
    gaps = dist[primary != 0]
    site = active[gaps.argmax()]
    target = np.argwhere(other)
    q = target[np.sum((target-site)**2, axis=1).argmin()]
    return dict(at=point(site[::-1]-MARGIN), nearest=point(q[::-1]-MARGIN),
                max=mm(gaps.max()), median=mm(np.median(gaps)))


def components(mask):
    n, _, boxes, _ = cv2.connectedComponentsWithStats(mask)
    areas = []
    for x,y,w,h,a in boxes[1:n]:
        areas.append([int(x)-MARGIN, int(y)-MARGIN, int(x+w-1)-MARGIN, int(y+h-1)-MARGIN, int(a)])
    # Record enclosed negative spaces independently of original path winding.
    n, _, boxes, _ = cv2.connectedComponentsWithStats(1-mask)
    voids = []
    for x,y,w,h,a in boxes[1:n]:
        if min(x,y) and x+w < mask.shape[1] and y+h < mask.shape[0]:
            voids.append([int(x)-MARGIN, int(y)-MARGIN, int(x+w-1)-MARGIN, int(y+h-1)-MARGIN, int(a)])
    return dict(components=areas, holes=voids)


def heiti_image(encoded, example):
    image = cv2.imdecode(np.frombuffer(b64decode(encoded), np.uint8), cv2.IMREAD_GRAYSCALE)
    raw = (image < 128).astype(np.uint8)
    y,x = np.where(raw)
    box = [int(x.min()), int(y.min()), int(x.max()), int(y.max())]
    clip = raw[box[1]:box[3]+1, box[0]:box[2]+1]
    mask = np.zeros_like(example)
    mask[MARGIN:MARGIN+101,MARGIN:MARGIN+101] = cv2.resize(clip, (101,101), interpolation=cv2.INTER_NEAREST)
    return mask, box


def observe(k):
    path = input_file(k)
    raw = read(path)
    source = raw["document"]
    masks, frame = polygon_masks(source["strokes"], raw["ink"])
    ink = polygon_masks([raw["ink"]])[0][0]
    black, box = heiti_image(raw["heiti"], ink)
    native = shape(parse(raw["ink"]))
    strokes = [shape(parse(s)) for s in source["strokes"]]
    union = unary_union(strokes)
    song = observations(masks, frame, source["medians"])
    for pen, median, body in zip(song["strokes"], source["medians"], strokes, strict=True):
        trace = LineString(median)
        pen.update(outside_ink_px=mm(trace.difference(native).length*SCALE),
                   outside_stroke_px=mm(trace.difference(body).length*SCALE))
    whole = dict(missing_px2=mm(native.difference(union).area*SCALE**2),
                 extra_px2=mm(union.difference(native).area*SCALE**2),
                 native=components(ink), heiti=components(black), heiti_frame=box,
                 native_gap=offsets(ink, black), heiti_gap=offsets(black, ink))
    result = dict(input_sha256=digest(path), source_sha256=raw["source_sha256"],
                  whole=whole, song=song, examples={})
    if raw["red"]:
        red, gfbox = red_masks(raw["red"])
        result["red"] = observations(red, gfbox)
        result["red"]["page"] = raw["red"]["page"]
        if len(red) != len(masks):
            raise ValueError("官方图笔数不符 " + k)
        for i, (a,b) in enumerate(zip(masks, red)):
            pen = result["red"]["strokes"][i]
            pen["origin"] = raw["red"]["origins"][i]
            pen["mark"] = raw["red"]["marks"][i]
            pen["red_gap"] = offsets(b,a)
            pen["song_gap"] = offsets(a,b)
            pen["centroid_delta"] = point(np.subtract(pen["center"], song["strokes"][i]["center"]))
    if raw["kage"]:
        lines = [v[3] for v in raw["kage"]["segments"]]
        result["primitives"] = observations(*axes_masks(lines), lines)
    for ref, ex in raw["examples"].items():
        result["examples"][ref] = observations(*polygon_masks(ex["strokes"]), ex["medians"])
    save(evidence_file(k), result)


def controls(keys):
    """Extract other characters named in notes as direct regional comparisons.

    A control may illustrate the mainland form of a local component. It is
    deliberately never mapped to a target by an inference rule.
    """
    output = ROOT/"controls.json"
    keys = keys or "".join(read(output))
    red = {}
    for page in (BOOK/"visible-standard").glob("*.json"):
        red.update({k:v for k,v in read(page).items() if k in keys})
    gf = read(BOOK/"input.json")
    refs = external({k:{} for k in keys})
    data = {}
    for k in keys:
        item = dict(gf=gf.get(k,{}).get("official"), red=red.get(k), examples=refs[k])
        if item["red"]:
            item["observations"] = observations(*red_masks(item["red"]))
        data[k] = item
    save(output,data)
    print("controls", len(data), "red", len(red))


def sheet(n, keys):
    cols = 2
    folder = ROOT/f"batch{n:02d}"
    folder.mkdir(exist_ok=True)
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{cols*717}" height="{ceil(len(keys)/cols)*132}">',
           '<rect width="100%" height="100%" fill="white"/>']
    for j,k in enumerate(keys):
        d = read(input_file(k))
        g, ids = d["document"], d["focus"]
        ref = next(iter(d["examples"].items()), ("", None))
        raw = [v[3] for v in d["kage"]["segments"]] if d["kage"] else []
        svg.append(f'<g transform="translate({j%cols*717} {j//cols*132})">')
        svg.append(label(1,13,k+"  原墨",13)+label(102,13,"落盘稿"))
        svg.append(graphic(0,[],ghost=d["ink"])+graphic(102,g["medians"],g["strokes"]))
        svg.append(label(204,13,"笔号 "+",".join(str(i) for i in ids)))
        svg.append(graphic(204,g["medians"],g["strokes"],ids))
        if d["red"]:
            svg.append(label(306,13,"GF "+str(d["red"]["page"])) + proof(306,d["red"],ids))
        else:
            svg.append(label(306,13,"原字与笔轴")+graphic(306,g["medians"],ids=ids,ghost=d["ink"]))
        svg.append(label(408,13,"黑体"))
        svg.append(f'<image x="408" y="13" width="103" height="103" href="data:image/png;base64,{d["heiti"]}"/>')
        if ref[1]:
            svg.append(label(510,13,ref[0]) + graphic(510,ref[1]["medians"],ref[1]["strokes"],ids))
        svg.append(label(612,13,"KAGE 原段") + graphic(612,raw))
        svg.append(label(1,128,"作者 "+d["author"]+"   国标 "+d["annex"]["code"]+"   GF "+(d["gf"] or "表外")))
        svg.append("</g>")
    svg.append("</svg>")
    (folder/"compare.svg").write_text("".join(svg))


def publish(through, report_progress=True):
    groups = read(QUEUE)
    selected = "".join(groups[:through])
    notes = read(ROOT/"notes.json")
    rows = {}
    live = read(BOOK/"manifest.json")
    if LEDGER.is_file() and set(read(LEDGER)) - set(selected):
        raise ValueError("不能回退已观察字数")
    for k in selected:
        d, e, note = read(input_file(k)), read(evidence_file(k)), notes[k]
        source = Path(live[k])
        if not (d["source_sha256"] == digest(source) == e["source_sha256"] ==
                note["source_sha256"]) or d["source"] != live[k]:
            raise ValueError("原稿有新版本 " + k)
        if e["input_sha256"] != digest(input_file(k)) or note["evidence_sha256"] != digest(evidence_file(k)):
            raise ValueError("原始对照或测量已变动 " + k)
        output = packet(ROOT/"glyphs", k)
        changed = output.is_file()
        changes = []
        if changed:
            draft = read(output)
            if draft["char"] != k or note.get("draft_sha256") != digest(output):
                raise ValueError("待核对的新稿 " + k)
            for name in ("medians", "strokes"):
                old = d["document"][name]
                changes.extend(i for i,(a,b) in enumerate(zip(old, draft[name], strict=True), 1) if a != b)
            if not changes:
                raise ValueError("无实际改动 " + k)
        elif note.get("draft_sha256"):
            raise ValueError("缺少新稿 " + k)
        focus = {}
        for i in d["focus"]:
            p = e["song"]["strokes"][i-1]
            focus[i] = dict(name=d["names"][i-1], center=p["center"], bbox=p["bbox"],
                            native=p["native"], outside_stroke_px=p["outside_stroke_px"])
            if "red" in e:
                r = e["red"]["strokes"][i-1]
                focus[i]["red"] = {a:r[a] for a in ("origin","mark","center","bbox","widths","centroid_delta")}
        obs = e["whole"]
        rows[k] = dict(**note, source=d["source"], changed=changed,
                       changed_strokes=sorted(set(changes)), count=len(d["names"]),
                       strokes=d["focus"], observations=focus, flags=d["flags"],
                       status="修订候选" if changed else "保留对照",
                       native_sha256=d["native_sha256"], input_sha256=e["input_sha256"],
                       evidence=str(evidence_file(k)), input=str(input_file(k)),
                       font_issue=d["font_scan"], official=d["gf"], annex=d["annex"]["code"],
                       author=d["author"], gf_page=e.get("red",{}).get("page"),
                       missing_px2=obs["missing_px2"], extra_px2=obs["extra_px2"],
                       heiti_gap=obs["heiti_gap"], native_gap=obs["native_gap"])
    save(LEDGER,rows)
    summary = dict(documents=len(rows), revised=sum(r["changed"] for r in rows.values()),
                   strokes=sum(r["count"] for r in rows.values()),
                   issues=Counter(f["kind"] for r in rows.values() for f in r["flags"]),
                   positions=Counter(t["name"] for r in rows.values() for t in r["observations"].values()),
                   groups=Counter(r["kind"] for r in rows.values()),
                   uncertain=[k for k,v in rows.items() if v["uncertainty"]],
                   gf=sum(bool(r["official"]) for r in rows.values()),
                   records_sha256=digest(LEDGER))
    save(ROOT/"summary.json",summary)
    print(summary, flush=True)
    if report_progress:
        progress("done" if through == len(groups) else "working")


def main():
    parser = ArgumentParser()
    parser.add_argument("task", choices=("collect", "controls", "measure", "sheet", "progress", "publish"))
    parser.add_argument("--batches", nargs="+", type=int)
    parser.add_argument("--keys", default="")
    parser.add_argument("--status", default="working")
    parser.add_argument("--through", type=int)
    parser.add_argument("--no-progress", action="store_true")
    args = parser.parse_args()
    if args.task == "collect":
        collect(args.keys, not args.no_progress)
    elif args.task == "controls":
        controls(args.keys)
    elif args.task == "progress":
        progress(args.status, args.keys)
    elif args.task == "publish":
        publish(args.through or len(read(QUEUE)), not args.no_progress)
    else:
        for n, keys in enumerate(read(QUEUE), 1):
            if args.batches and n not in args.batches:
                continue
            if args.task == "measure":
                for k in keys:
                    if not args.keys or k in args.keys:
                        observe(k)
            elif args.task == "sheet":
                sheet(n,keys)


if __name__ == "__main__":
    main()
