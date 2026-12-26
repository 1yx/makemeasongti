"""Read-only inventory of the current saved versions and matching evidence."""
from functools import lru_cache
import csv
import hashlib
import json
from pathlib import Path
if __package__:
    from .artifacts import file_key
    from .qualification import qualify,active_mode
else:
    from artifacts import file_key
    from qualification import qualify,active_mode


def read(path, fallback=None):
    try:
        return json.loads(path.read_bytes())
    except (OSError,ValueError):
        return fallback


def stamp(path):
    try:
        s=path.stat()
        return (s.st_mtime_ns,s.st_size)
    except OSError:
        return None


@lru_cache(maxsize=60000)
def digest(path,version):
    if version:
        try:
            return hashlib.sha256(path.read_bytes()).hexdigest()
        except OSError:
            pass
    return None


@lru_cache(maxsize=60000)
def evidence(file,version):
    if not version:
        return None,False
    row=read(file,{})
    if "verdict" in row and isinstance(row["verdict"],dict):
        v=row["verdict"]
        ok=(v.get("verdict")=="machine_pass" and not v.get("blocking")
            and not v.get("requires_review") and "quad_checks" in row
            and not row["quad_checks"].get("issues"))
        return v.get("glyph_sha256"),ok
    return row.get("sha256"),row.get("issues")==[]


@lru_cache(maxsize=35000)
def observation(file,version):
    """Keep just the evidence used by the display, never the full paths."""
    rec=read(file,{}) if version else {}
    if "measurement" in rec:
        q=rec["measurement"]
        direct=bool(rec.get("reference") and q.get("pairs"))
        complete=bool(q.get("shape") and rec.get("wenkai"))
        return rec.get("sha256"),complete,direct
    if "normal" in rec and "area" in rec:
        return rec.get("sha256"),True,False
    return None,False,False


@lru_cache(maxsize=8000)
def replay(file,version):
    if not version:
        return None,None,False
    row=read(file,{})
    qa=row.get("qa",{})
    v=qa.get("verdict",{})
    m=qa.get("quad_checks",{}).get("measurements",{})
    ok=bool(row.get("unchanged") and row.get("complete") and row.get("reference")
            and v.get("verdict")=="machine_pass" and not v.get("requires_review")
            and not v.get("blocking") and not v.get("missing_evidence")
            and not qa.get("quad_checks",{}).get("issues")
            and m.get("shape") and m.get("pairs")
            and "ownership_checks" in qa and "shape_checks" in qa)
    return row.get("sha256"),row.get("quad_sha256"),ok


@lru_cache(maxsize=18000)
def rendering(file,version):
    row=read(file,{}) if version else {}
    return row.get("sha256"),all(row.get(key,{}).get("loss")==0 and
                                 row.get(key,{}).get("added")==0 for key in ("normal","area"))


def folder_keys(d,suffix=".json"):
    try:
        return {p.name[0] for p in d.iterdir() if len(p.name)==len(suffix)+1 and p.name.endswith(suffix)}
    except OSError:
        return set()


def signed_as(record):
    return (record.get("glyph_sha256") or record.get("draft_sha256")
            or (record.get("source_sha256") if not record.get("changed") else None))


def queue_members(queue):
    """Queues are either per-glyph maps, maps under rows, or batches of characters."""
    if isinstance(queue, dict):
        rows=queue.get("rows",queue)
        if isinstance(rows,dict):
            return {k for k in rows if len(k)==1}
    if isinstance(queue,list):
        return set("".join(group for group in queue if isinstance(group,str)))
    return set()


def rounds(base,role):
    # Discover new review and order rounds even when the server predates them.
    return sorted((d for d in base.glob(role+"*") if d.is_dir() and
                   (d.name==role or d.name[len(role):].isdigit())),
                  key=lambda d:int(d.name[len(role):] or "1"))


def ledger(base,role,inventory):
    assigned=set()
    signed={}
    edits=set()
    submitted=0
    batch=0
    jobs=[]
    for folder in rounds(base,role):
        latest=read(folder/"records.json",{})
        todo=read(folder/"queue.json",{})
        if not isinstance(latest,dict):
            latest={}
        queued=queue_members(todo)
        if isinstance(todo,list) and todo and isinstance(todo[0],str):
            batch=len(todo[0])
        chars=(queued|latest.keys()) & inventory.keys()
        if not chars:
            continue
        assigned.update(chars)
        count=0
        for k in chars:
            entry=latest.get(k)
            h=signed_as(entry) if isinstance(entry,dict) else None
            if not h:
                continue
            count+=1
            signed.setdefault(k,set()).add(h)
            if entry.get("changed"):
                edits.add(k)
        submitted+=count
        jobs.append(dict(id=folder.name,records=count,total=len(chars)))
    return assigned,signed,edits,submitted,batch,jobs


def matches_review(row,h):
    return bool(h and signed_as(row)==h)


def saved_glyph(folder,k,expected=None):
    """Prefer distinct code-point paths for canonically equivalent inputs."""
    key=file_key(k)
    for stem in dict.fromkeys([key,k]):
        f=folder/"glyphs"/(stem+".json")
        tag=stamp(f)
        if tag is None or (expected and digest(f,tag)!=expected):
            continue
        if key!=k and read(f,{}).get("char")!=k:
            continue
        return f


def downstream(base,paths):
    """Follow signed child revisions, including later rounds created live.

    A sibling edit cannot overwrite another agent's work. Require a matching
    parent and payload hash, even when the record arrived before its files.
    """
    revisions={}
    for role,first in (("review",9),("order",6),("shapes",1),("changes",1)):
        for folder in rounds(base,role):
            if int(folder.name[len(role):] or "1")<first:
                continue
            for k,row in read(folder/"records.json",{}).items():
                if k not in paths or not row.get("changed"):
                    continue
                parent=row.get("source_sha256")
                child=signed_as(row)
                if not child or not parent or child==parent:
                    continue
                f=saved_glyph(folder,k,child)
                if f is None:
                    continue
                revisions.setdefault(k,{}).setdefault(parent,{})[child]=f
    conflicts={}
    for k,tree in revisions.items():
        h=digest(paths[k],stamp(paths[k]))
        seen=set()
        while h in tree:
            if h in seen or len(tree[h])!=1:
                conflicts[k]=[str(f)for f in tree[h].values()]
                break
            seen.add(h)
            h,paths[k]=next(iter(tree[h].items()))
    return conflicts


def gsc_members(folder,order):
    """Read publication tiers for reporting after all verdicts are computed."""
    groups=[]
    assigned=set()
    for n,label in enumerate(("GSC 一级字","GSC 二级字","GSC 三级字"),1):
        filename=folder/f"gsc_tier_{n}.txt"
        if not filename.is_file():
            return []
        rows=[line.split() for line in filename.read_text(encoding="utf-8-sig").splitlines()
              if line.strip()]
        if not rows or any(len(row)!=2 or not row[0].isdigit() or len(row[1])!=1 for row in rows):
            raise ValueError("分级字表格式错误 "+filename.name)
        keys=[row[1] for row in rows]
        if not set(keys)<=order.keys() or len(set(keys))!=len(keys) or assigned.intersection(keys):
            raise ValueError("分级字表存在重复或超出总表 "+filename.name)
        groups.append((label,keys))
        assigned.update(keys)
    other=[k for k in order if k not in assigned]
    if other:
        groups.append(("规范表外字",other))
    return groups


def top_radicals(database,keys,limit=30):
    """Use the database's radical as-is, counting each tier member once."""
    position={k:i for i,k in enumerate(keys,1)}
    lookup={}
    with database.open(encoding="utf-8-sig",newline="") as stream:
        for row in csv.DictReader(stream):
            k=row["character"]
            if k not in position:
                continue
            radical=row["radical"].strip()
            if (not radical or k in lookup or
                    int(row["general_standard_num"])!=position[k]):
                raise ValueError(f"一级字归部或序号不一致 {k}")
            lookup[k]=radical
    if len(lookup)!=len(keys):
        raise ValueError("一级字缺少归部记录或存在重复")
    groups={}
    for k in keys:
        groups.setdefault(lookup[k],[]).append(k)
    return sorted(groups.items(),key=lambda pair:(-len(pair[1]),pair[0]))[:limit]


@lru_cache(maxsize=2)
def site_tier1(path,version):
    """Membership comes from the actual site manifest, independently of QA."""
    doc=read(path) if version else None
    if not isinstance(doc,dict) or not isinstance(doc.get("characters"),dict):
        return None
    return {k for k,v in doc["characters"].items()
            if isinstance(v,dict) and v.get("tier")==1}


def eligible_radicals(groups,passed,checked,listed=None):
    selected=[(b,keys)for b,keys in groups if len(keys)>=8]
    rows=tier_counts(selected,passed,checked)
    if listed is not None:
        for item,(_,keys) in zip(rows,selected):
            item["listed"]=sum(k in listed for k in keys)
    return rows


def tier_counts(groups,passed,checked):
    result=[]
    for label,keys in groups:
        remaining="".join(k for k in keys if k not in passed)
        result.append(dict(name=label,total=len(keys),accepted=len(keys)-len(remaining),
                           pending=remaining,verified=sum(k in checked for k in keys)))
    return result


class Inventory:
    def __init__(self,base):
        self.base=base
        self.plan=read(base/"plan.json")
        self.order=read(base/"input.json")
        self.tiers=gsc_members(base.resolve().parents[3]/"vendor/gsc",self.order) if len(base.resolve().parents)>3 else []
        self.all_radicals=[]
        self.radicals=[]
        if self.tiers:
            for name,h in self.plan.get("hashes",{}).items():
                table=Path(name)
                if table.name=="gsc_db.csv" and digest(table,stamp(table))==h:
                    self.all_radicals=top_radicals(table,self.tiers[0][1],limit=None)
                    self.radicals=self.all_radicals[:30]
                    break
        self.history=read(Path(self.plan["source"])/"results.json")
        self.original={k:Path(r["folder"])/"glyphs"/(k+".json")
                       for k,r in self.history.items() if r["state"]!="切分待复核"}
        self.paths={}
        self.passed=set()
        self.checked=set()

    def cohort(self,paths,checked,passed,extra_traces=()):
        """One row per distinct review character, including newly assigned work."""
        group,edits,revised,reports,_,tasks=ledger(self.base,"review",self.order)
        assigned,follow,_,_,batch,_=ledger(self.base,"order",self.order)
        names=("edited","reviewed","review_current","screen","geometry","quad","matched",
               "order","accepted","pending","no_trace","with_standard","waiting",
               "order_changed","review_changed","review_due")
        counts=dict.fromkeys(names,0)
        counts.update(edited=len(revised),reviewed=len(edits),review_due=len(group-edits.keys()))
        for k in group:
            path=paths.get(k)
            if not path:
                counts["pending"]+=1
                continue
            h=digest(path,stamp(path))
            name=file_key(k)+".json"
            def seen(kind):
                p=self.base/kind/name
                sha,complete,direct=observation(p,stamp(p))
                return (bool(h and h==sha and complete),direct)
            browser,_=seen("screen")
            spatial,direct=seen("quad")
            geom=k in checked
            counts["review_current"]+=h in edits.get(k,())
            counts["review_changed"]+=k in edits and h not in edits[k]
            counts["order"]+=h in follow.get(k,())
            counts["order_changed"]+=k in follow and h not in follow[k]
            counts["screen"]+=browser
            counts["geometry"]+=geom
            counts["quad"]+=spatial
            counts["matched"]+=browser and geom and spatial
            if k in passed:
                counts["accepted"]+=1
            elif not (browser and geom and spatial):
                counts["pending"]+=1
            elif not direct and k not in extra_traces and not self.order[k]["official"]:
                counts["no_trace"]+=1
            else:
                counts["waiting"]+=1
                counts["with_standard"]+=bool(self.order[k]["official"])
        extra=assigned-group
        other=sum(digest(paths[k],stamp(paths[k])) in follow.get(k,())
                  for k in extra if k in paths)
        return dict(total=len(group),assigned=len(group & assigned),other=len(extra),
                    other_checked=other,batch_size=batch,rounds=len(tasks),
                    submissions=reports,tasks=tasks,**counts)

    def candidates(self):
        out=self.original.copy()
        for name in ("solid","final","recovered","reworked","drafts","order","review",
                     "order2","review2","review3","review4","order3","repairs","order/variants",
                     "recovered_review","review5","order4","review6","order5","review7","review8",
                     "ownership","recut","corrections"):
            d=self.base/name
            if name in ("final","recovered"):
                keys=folder_keys(d/"done")
            elif name=="solid":
                keys=folder_keys(d/"detail","-qa.json")
            else:
                records=read(d/"records.json",{})
                keys={k for k,v in records.items() if k not in out or v.get("changed")
                      or (name=="review4" and out[k].parents[1].name=="recovered")}
            for k in keys:
                if k not in self.order:
                    continue
                expected=None
                if name not in ("final","recovered","solid"):
                    row=records[k]
                    expected=row.get("glyph_sha256") or row.get("draft_sha256")
                f=saved_glyph(d,k,expected)
                if name=="review4" and not records[k].get("changed") and f is None:
                    f=saved_glyph(self.base/"solid",k,expected)
                if f is not None:
                    out[k]=f
        self.conflicts=downstream(self.base,out)
        return {k:out[k] for k in self.order if k in out}

    def refresh(self):
        self.paths=self.candidates()
        passed=set()
        checked=set()
        qa_root=self.base/"audit"
        newer=self.base/"inspection"
        post=self.base/"postflight"/"records"
        publication=self.base/"witness-active.json"
        release_stamp=stamp(publication)
        active=read(publication,{})
        version=active.get("version")
        independent=active_mode(self.base,active,stamp)
        if publication.exists() and not version:
            independent=None
        traced=set()
        measured=set()
        for k,f in self.paths.items():
            h=digest(f,stamp(f))
            if not h or k in self.conflicts:
                continue
            audit=newer/(file_key(k)+".json")
            tag=stamp(audit)
            if not tag:
                audit=qa_root/audit.name
                tag=stamp(audit)
            sa,ok=evidence(audit,tag)
            if sa!=h:
                continue
            checked.add(k)
            if independent is None:
                continue
            if version:
                approved,ready,trace=qualify(self.base,version,k,file_key(k)+".json",f,h,stamp,
                                              independent=independent)
                if ready:
                    measured.add(k)
                if trace:
                    traced.add(k)
                if approved:
                    passed.add(k)
                continue
            if not ok:
                continue
            name=file_key(k)+".json"
            replayed=post/name
            rh,qh,verdict=replay(replayed,stamp(replayed))
            if rh==h:
                quad=self.base/"quad"/name
                screen=self.base/"screen"/name
                if (verdict and qh and qh==digest(quad,stamp(quad))
                        and rendering(screen,stamp(screen))==(h,True)
                        and observation(quad,stamp(quad))==(h,True,True)
                        and evidence(quad,stamp(quad))==(h,True)):
                    passed.add(k)
                continue
            qa=f.parents[1]/"detail"/(k+"-qa.json")
            sq,approved=evidence(qa,stamp(qa))
            if approved and sq==h:
                passed.add(k)
        # A release may have been promoted during the scan. Avoid mixing
        # the checks of two editions into a transient dashboard count.
        if release_stamp!=stamp(publication):
            return self.refresh()
        self.checked=checked
        self.passed=passed
        available=None
        if self.all_radicals and len(self.base.resolve().parents)>3:
            site=self.base.resolve().parents[3]/"build"/"site-manifest.json"
            available=site_tier1(site,stamp(site))
        return dict(accepted=len(passed),checked=len(checked),candidates=len(self.paths),
                    cohort=self.cohort(self.paths,checked,passed,traced),verified=len(measured),
                    conflicts=len(self.conflicts),independent=independent,
                    tiers=tier_counts(self.tiers,passed,measured),
                    radicals=tier_counts(self.radicals,passed,measured),
                    eligible=eligible_radicals(self.all_radicals,passed,measured,available))


if __name__=="__main__":
    import argparse
    ap=argparse.ArgumentParser()
    ap.add_argument("base",type=Path)
    ap.add_argument("--write",type=Path)
    args=ap.parse_args()
    index=Inventory(args.base.resolve())
    print(index.refresh())
    if args.write:
        target=args.write.with_suffix(".new")
        target.write_text(json.dumps({k:str(f) for k,f in index.paths.items()},ensure_ascii=False))
        target.replace(args.write)
