"""Prepare a fresh batch of interior edge sites, using the task list as routing only."""
from pathlib import Path
from collections import Counter
from draft_shapes import BOOK, ROOT, digest, file_key, read, write, old_ids

OUT = BOOK / "shapes2"


def progress(keys, *, done=0, changed=0, total, skipped, state="working", stage="梳理笔位"):
    write(BOOK/"agents/drafts.json",dict(stage=stage,task="内缘转折复查",upstream="落盘稿件",
        released=total,prior_extra=667,phase="verify",done=done,total=total,changed=changed,
        skipped=skipped,status=state,keys="".join(keys)[:8]))


def build():
    manifest = read(BOOK / "manifest.json")
    tasks = read(BOOK / "interior-alerts.json")
    order = set("".join(read(BOOK/"order6/queue.json")))
    review = read(BOOK / "review9/queue.json")
    old = read(BOOK/"shapes/records.json")
    queue, deferred = {}, {}
    for k,sites in tasks.items():
        p = Path(manifest[k]).resolve()
        if not p.is_relative_to(ROOT) or "repairs" in p.parts:
            deferred[k] = "主流程复验"
            continue
        concurrent = sorted({i for pair in review.get(k,{}).get("pairs",[]) for i in pair})
        if concurrent:
            sites = [site for site in sites if site["affected"] not in concurrent]
            if not sites:
                deferred[k] = "同笔号交给review9"
                continue
        if k in old and old[k]["changed"]:
            deferred[k] = "上一轮已修，待重测"
            continue
        sha = digest(p.read_bytes())
        _ids, _origin, locked = old_ids(k,p,sha)
        if locked:
            deferred[k] = "保留浏览器改稿"
            continue
        origin = "manifest"
        if k in order:
            f = (BOOK/f"order6/glyphs/{file_key(k)}.json").resolve()
            if f.is_file() and f.is_relative_to(BOOK/"order6") and "repairs" not in f.parts:
                p = f
                sha = digest(p.read_bytes())
                origin = "order6"
        target = sorted({site["affected"] for site in sites})
        stroke_ids = sorted(set(target) | {i for site in sites for i in site["strokes"]})
        queue[k] = dict(file=str(p.relative_to(ROOT)),source_glyph_sha256=sha,
            source_file_group=origin,concurrent=concurrent,queue_group="原字内部笔缘",
            suspect_ids=stroke_ids,uncovered=stroke_ids,affected=target,browser_modified=False)
    write(OUT / "queue.json", queue)
    write(OUT / "deferred.json",deferred)
    write(OUT / "workload.json",dict(total=len(queue),covered=0,deferred=len(deferred),
        deferred_groups=Counter(deferred.values()),source_groups=Counter(v["source_file_group"] for v in queue.values()),
        targets=sum(len(v["affected"]) for v in queue.values())))
    progress(queue,total=len(queue),skipped=len(deferred))


if __name__ == "__main__":
    build()
