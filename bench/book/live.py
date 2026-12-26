"""Local-only, read-only dashboard. Reads completed snapshots, never mutates jobs."""
import argparse
from html import escape
if __package__:
    from .current import Inventory,folder_keys,stamp
else:
    from current import Inventory,folder_keys,stamp
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import os
import subprocess
import threading
import time
from urllib.parse import urlsplit,parse_qs

here = Path(__file__).resolve().parent
edition = None
book_files = {}


def read(path, fallback=None):
    try:
        return json.loads(path.read_bytes())
    except (OSError,ValueError):
        return fallback


def ls(path):
    try:
        return os.listdir(path)
    except OSError:
        return []


def keys(path):
    return {f[0] for f in ls(path) if len(f)==6 and f.endswith(".json")}


def jobs():
    raw=subprocess.check_output(["ps","-axo","pid,ppid,command"],text=True,errors="replace")
    rows=[line.split(None,2) for line in raw.splitlines() if line.strip()]
    root=str(base)
    workers=sum(1 for row in rows if len(row)==3 and root+"/bench/book/produce.py --worker" in row[2] and row[2].startswith(root+"/"))
    active=[]
    stages=[("finalize.mjs","生成中线","-check.json"),
            ("verify.mjs","浏览器验收","-qa.json"),
            ("audit.py","轮廓复核","shape_checks"),
            ("heiti.mjs","四象限对照","quad_checks")]
    for pid,parent,cmd in rows:
        if not ("engine/" in cmd and " -c " not in cmd and not cmd.startswith(("/usr/bin/caffeinate","rex "))):
            continue
        group=cmd.split()[-1]
        if not group or not set(group)<=chars:
            continue
        matches=[d for d in ("final","solid","recovered","reworked","recut","corrections")
                 if (base/d/"detail"/(group[0]+".json")).exists()
                 and (base/d/"detail"/(group[-1]+".json")).exists()]
        if not matches:
            continue
        d=next((d for d in matches if "/"+d+" " in cmd),matches[0])
        folder=base/d/"detail"
        for name,label,suffix in stages:
            if "engine/"+name+" " not in cmd:
                continue
            if suffix.startswith("-"):
                left=[k for k in group if not (folder/(k+suffix)).exists()]
            else:
                left=[k for k in group if suffix not in read(folder/(k+"-qa.json"),{})]
            if left:
                active.append(dict(name=label,keys="".join(left)[:8],done=len(group)-len(left),
                                   total=len(group),batch=False,first=group[0],job=pid))
    return workers,active


# Keep concurrent lanes in a stable, production-order list regardless of PID.
PIPELINE={"切分队列":0,"多方案重切":1,"drafts":2,"生成中线":3,"浏览器验收":4,
          "轮廓复核":5,"四象限对照":6,"order":7,"review":8,"独立验收":9,"成稿复验":9,"规范与逐笔复验":10}


def ordered(rows):
    return sorted(rows,key=lambda x:(PIPELINE.get(x.get("agent",x["name"]),9),
                                    x.get("first",""),x["name"]))


@lru_cache(maxsize=4096)
def finished_qa(p,version):
    return version is not None and 'quad_checks' in read(p,{})


def legacy_rows(snapshot):
    # Already open pages poll the original URL and render the label as markup.
    # Supply native meters until those pages next load the current HTML.
    rows=[]
    for job in snapshot["active"]:
        title=escape(job["name"])
        if "total" in job:
            n,t=int(job["done"]),int(job["total"])
            title+=f'　{n}/{t}<br><progress value="{n}" max="{t}" style="accent-color:#18776a;width:148px;height:11px"></progress>'
        rows.append(dict(job,name=title,keys=escape(job["keys"])))
    if rows:
        rows[0]["name"]+='<style>#summary .line:nth-child(2)>span{font-size:0}#summary .line:nth-child(2)>span:after{content:"当前已通过";font-size:15px}</style>'
    return dict(snapshot,active=rows)


AGENTS=(
    ("drafts","切分修订",("drafts",)),
    ("order","笔顺与方向",("order","order2")),
    ("review","轮廓与中线",("review","review2","review3")),
)


def agent_edits(info):
    changed=info.get("changed",0)
    keys=info.get("keys","")
    if isinstance(changed,str) and isinstance(keys,int):
        changed,keys=keys,changed
    if isinstance(keys,list):
        keys="".join(k for k in keys if isinstance(k,str))
    if not isinstance(keys,str):
        keys=""
    try:
        return max(0,int(changed)),keys[:8]
    except (ValueError,TypeError):
        return len(set(changed or ())) if isinstance(changed,(str,list)) else 0,keys[:8]


def agent_rows(ready,cohort):
    folder=base/"solid"/"detail"
    examined=sum(finished_qa(f,stamp(f)) for f in folder.glob("*-qa.json"))
    upstream={"drafts":("首轮切分疑难字",None),
              "order":("四象限对照",len(ready-order_excluded)),
              "review":("疑难稿四象限对照",examined)}
    result=[]
    for key,title,prior in AGENTS:
        file=base/"agents"/(key+".json")
        info=read(file,{})
        checked=sum(history_counts.get(name,0) for name in prior)+info.get("prior_extra",0)
        done=max(0,int(info.get("done",0)))
        total=max(0,int(info.get("total",0)))
        changed,current_keys=agent_edits(info)
        mtime=int(file.stat().st_mtime) if file.exists() else 0
        state=info.get("status")
        status={"working":"复核中","waiting":"等候上游","done":"已完成"}.get(state,"等候报告")
        if state=="working" and time.time()-mtime>600:
            status="等待新进度"
        upstream_name,released=upstream[key]
        task=info.get("task","待分派")
        stage=info.get("stage","")
        origin=info.get("upstream",upstream_name)
        # A running task has its own queue. Never present cumulative review
        # totals as the currently assigned subgroup of a later order task.
        parts=info.get("groups",[])
        result.append(dict(id=key,title=title,task=task,groups=parts,
                           upstream=origin,
                           released=info.get("released",released),
                           stage=stage,status=status,done=done,total=total,
                           changed=changed,prior=checked,keys=current_keys,
                           skipped=info.get("skipped",0),reported=mtime))
    return result


def inline_agents(state):
    """Expose the same numeric updates in tabs opened before the agent cards."""
    items=[]
    for agent in state["agents"]:
        label=(f'子代理 · {agent["title"]}　{agent["status"]} · 已改 {agent["changed"]}　'
               f'上游 {agent["upstream"]}')
        if agent["released"] is not None:
            label+=f'已交 {agent["released"]}'
        items.append(dict(name=label,agent=agent["id"],keys=agent["keys"],done=agent["done"],
                          total=agent["total"],batch=False))
    return dict(state,active=ordered(items+state["active"]))


def snapshot():
    global last,scan
    with lock:
        if time.monotonic()-last<1:
            return cache
        first=keys(base/"first/done")
        ready=keys(base/"final/done")
        for k in first-cut.keys():
            d=read(base/f"first/done/{k}.json")
            if d:
                cut[k]=d
        timeline=(base/"first.log").read_text().splitlines()
        recent=[r.split()[0] for r in timeline[-32:] if r and r.split()[0] in cut][-12:][::-1]
        workers,active=jobs()
        pending="".join(k for k in extra if k not in first)
        if workers and pending:
            active.append(dict(name="切分队列",keys=pending[:workers],batch=True,done=len(first),total=len(extra)))
        planned="".join((base/f"batches/{n}.txt").read_text().strip()
                        for n in ("layouts","rest") if (base/f"batches/{n}.txt").is_file())
        if planned:
            cut2=keys(base/"layouts/done")
            todo="".join(k for k in planned if k not in cut2)
            if workers and todo:
                active.append(dict(name="多方案重切",keys=todo[:8],done=len(planned)-len(todo),total=len(planned),batch=True))
        for job in (base/"progress").glob("*.json"):
            state=read(job,{})
            if (state.get("keys") and state.get("done",0)<state.get("total",1)
                    and time.time()-job.stat().st_mtime<300):
                active.append(state)
        audit=read(base/"inspection-summary.json",{})
        stats=[]
        for key,title,total in [("drafts","切分修订",239),("order","笔顺与方向",177),("review","成稿复核",483),
                                ("order2","规范笔位复查",136),("review2","中线复查",47),("review3","笔轴复查",455),("review4","新增字复查",358)]:
            folder=base/key
            records=read(folder/"records.json",{})
            if not folder.exists():
                continue
            stats.append(dict(name=title,total=total,records=len(records),glyphs=len(keys(folder/"glyphs"))))
        recentqa = []
        if (base/"finish.log").exists():
            recentqa=[s.split()[-1] for s in (base/"finish.log").read_text().splitlines() if s.startswith("finished ")]
        if scan is None or scan.done():
            if scan is not None:
                cache.update(scan.result())
                scan=None
            if time.monotonic()-cache.get("_scan",-100)>7:
                scan=pool.submit(index.refresh)
                cache["_scan"]=time.monotonic()
        # Tabs opened before the expandable panel still render the compact
        # progression rows on their next two-second poll.
        tiers=[dict(name=f"{t['name']}通过率 {100*t['accepted']/t['total']:.2f}%",
                    total=t["total"],records=t["accepted"],glyphs=t["verified"],tier=True)
               for t in cache.get("tiers",[]) if t["total"]]
        stats=tiers+stats
        audit["checked"]=cache["checked"]
        middle=folder_keys(base/"final/detail","-check.json")
        checked=folder_keys(base/"final/detail","-qa.json")
        waiting={k:read(base/f"final/detail/{k}-qa.json",{}) for k in checked-ready}
        steps=[dict(name="生成中线",done=len(middle)),dict(name="浏览器验收",done=len(checked)),
               dict(name="轮廓复核",done=len(ready)+sum("shape_checks" in q for q in waiting.values())),
               dict(name="四象限对照",done=len(ready)+sum("quad_checks" in q for q in waiting.values()))]
        cache.update(edition=edition,total=len(chars),old=cache["accepted"],extra=len(extra),first=len(first),steps=steps,agents=agent_rows(ready,cache["cohort"]),
                     missing=len(chars)-cache["candidates"],pending=cache["candidates"]-cache["accepted"],
                     passed=sum(d["cut"] for d in cut.values()),ready=len(ready),
                     completed=len(keys(base/"final/glyphs")),active=ordered(active),stats=stats,audit=audit,
                     workers=workers,recent=[cut[k] for k in recent],review="".join(recentqa)[-12:],
                     updated=int(time.time()),recentTime=int((base/"first.log").stat().st_mtime))
        last=time.monotonic()
        return cache.copy()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path=urlsplit(self.path)
        if path.path=="/":
            body=(here/"live.html").read_bytes()
            mime="text/html"
        elif path.path in book_files:
            file=book_files[path.path]
            if not file.is_file():
                return self.send_error(404)
            body=file.read_bytes()
            mime="text/html" if file.suffix==".html" else "application/json"
        elif path.path=="/status":
            state=snapshot()
            if (parse_qs(path.query).get("v") in (["2"],["4"]) or
                   not path.query and self.headers.get("Referer","").endswith("/")):
                state=inline_agents(state)
            if parse_qs(path.query).get("v")==["3"]:
                state=dict(state,agents=[dict(a,task="上游 "+a["upstream"]) for a in state["agents"]])
            if not path.query and self.headers.get("Referer","").endswith("/"):
                state=legacy_rows(state)
            body=json.dumps(state,ensure_ascii=False).encode()
            mime="application/json"
        elif path.path=="/glyph":
            k=parse_qs(path.query).get("k",[""])[0]
            if k not in chars:
                return self.send_error(404)
            p=base/"data/font-inputs"/f"{ord(k):x}.json"
            f=index.paths.get(k,base/f"first/glyphs/{k}.json")
            g=read(f) or {}
            body=json.dumps(dict(path=read(p,{ }).get("path",""),strokes=g.get("strokes",[]),
                                 medians=g.get("medians",[]),accepted=k in index.passed)).encode()
            mime="application/json"
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type",mime+"; charset=utf-8")
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (ConnectionError,BrokenPipeError):
            pass
    def log_message(self,*args):
        pass


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("base",type=Path)
    ap.add_argument("--port",type=int,default=4418)
    ap.add_argument("--edition",help="显示指定已通过版次的逐笔查阅入口")
    args=ap.parse_args()
    base=args.base.resolve()
    chars=set(read(base/"input.json"))
    if args.edition:
        edition=args.edition
        folder=base/"editions"/edition
        if folder.parent!=base/"editions" or edition in (".",".."):
            ap.error("无效的版次名")
        meta=read(folder/"summary.json",{})
        catalogue=read(folder/"catalogue.json",{})
        if (meta.get("edition")!=edition or meta.get("state")!="已通过" or
                set(catalogue)!=chars or not (folder/"index.html").is_file()):
            ap.error("查阅版缺少成稿或验收未完成")
        book_files={"/book/":folder/"index.html","/book/catalogue.json":folder/"catalogue.json"}
        book_files.update({f"/book/glyphs/{ord(k):x}.json":folder/"glyphs"/f"{ord(k):x}.json"
                           for k in chars})
    extra=(base/"extra.txt").read_text()
    index=Inventory(base)
    order_excluded=set(read(base/"order3/reserved.json",[]))
    for group in ("order2","review2","review3"):
        order_excluded.update(read(base/group/"records.json",{}))
    history_counts={k:len(read(base/k/"records.json",{})) for _,_,stages in AGENTS for k in stages}
    lock=threading.Lock()
    pool=ThreadPoolExecutor(max_workers=1)
    scan=None
    cut,cache={},index.refresh()
    cache["_scan"]=time.monotonic()
    last=-100
    ThreadingHTTPServer(("127.0.0.1",args.port),Handler).serve_forever()
