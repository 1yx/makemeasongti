"""Bind evidence to the submitted file, original ink and rendered controls.

Legacy reports can still be reproduced for older snapshots. Activation of
the independent procedure requires an immutable evaluation of every known
rejection and each of its recorded stroke indices.
"""
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path


def guard(qa,has_skeleton):
    """Retain *every* previous blocker and all genuine discrepancies."""
    v=qa.get("verdict",{})
    cross=qa.get("quad_checks",{})
    measure=cross.get("measurements",{})
    if (not cross or v.get("blocking") or v.get("missing_evidence")
            or not measure.get("shape") or not v.get("glyph_sha256")
            or "shape_checks" not in qa or "ownership_checks" not in qa):
        return False
    if not has_skeleton:
        return bool(v.get("verdict")=="machine_pass" and not v.get("requires_review")
                    and not cross.get("issues") and measure.get("pairs"))
    warnings=cross.get("issues",[])
    return bool(cross.get("prior")=="machine_pass" and not cross.get("prior_blocking")
                and v.get("verdict")=="needs_review" and v.get("reasons")==["quad_order"]
                and v.get("soft")==["quad_order"] and not measure.get("pairs")
                and not measure.get("ref_count") and not measure.get("kai_patch_mismatch")
                and len(warnings)==1 and warnings[0].get("axis")=="order"
                and not warnings[0].get("block") and not warnings[0].get("strokes"))


def read(p):
    try:
        return json.loads(p.read_bytes())
    except (ValueError,OSError):
        return {}


@lru_cache(maxsize=95000)
def signature(p,stamp):
    if stamp:
        try:
            return sha256(p.read_bytes()).hexdigest()
        except OSError:
            pass


@lru_cache(maxsize=24000)
def summary(p,stamp):
    row=read(p) if stamp else {}
    labels=row.get("norm",{})
    trajectory=row.get("trajectory") or ""
    inputs=row.get("inputs",{})
    complete=bool(trajectory and row.get("issues")==[] and
                  row.get("points")==len(labels.get("code",""))>0
                  and set(inputs)=={"inspection","quad","kage-check","screen"})
    pixels=row.get("screen",{})
    rendered=all(pixels.get(view,{}).get(side)==0 for view in ("normal","area")
                 for side in ("loss","added"))
    return (row.get("sha256"),row.get("version"),inputs,complete,
            trajectory.startswith("GlyphWiki/"),bool(trajectory),
            row.get("original"),row.get("masks"),rendered)


@lru_cache(maxsize=24000)
def prior(file,stamp,skeleton):
    if not stamp:
        return None,None,False
    item=read(file)
    if "qa" in item:
        return (item.get("sha256"),item.get("quad_sha256"),
                bool(item.get("unchanged") and item.get("complete")
                     and bool(item.get("reference"))!=skeleton
                     and guard(item["qa"],skeleton)))
    return item.get("verdict",{}).get("glyph_sha256"),None,guard(item,skeleton)


def qualify(base,version,k,name,path,h,stamp,*,independent=False):
    target=base/"witnesses"/name
    source,rev,inputs,complete,skeleton,trace,ink,masks,screen=summary(target,stamp(target))
    if source!=h or not version or version!=rev:
        return False,False,False
    for kind,expected in inputs.items():
        if kind not in ("inspection","screen","kage-check","quad"):
            return False,False,False
        f=base/kind/name
        if not expected or signature(f,stamp(f))!=expected:
            return False,False,False
    if independent:
        original=base/"data"/"font-inputs"/f"{ord(k):x}.json"
        mask=base/"masks"/name
        if (not ink or not masks or signature(original,stamp(original))!=ink
                or signature(mask,stamp(mask))!=masks):
            return False,False,False
        return complete and screen,True,trace
    if not complete:
        return False,True,trace
    # Replay was made on an isolated copy, so its signature refers to
    # the original submitted bytes. A mutated replay is never accepted.
    post=base/"postflight"/"records"/name
    ph,qh,allowed=prior(post,stamp(post),skeleton)
    if ph==h:
        return bool(allowed and qh and qh==inputs["quad"]),True,trace
    old=path.parents[1]/"detail"/(k+"-qa.json")
    qh,_,allowed=prior(old,stamp(old),skeleton)
    return bool(allowed and qh==h),True,trace


def regressions(baseline,new):
    """Each previously caught rejection and each numbered target is retained."""
    def keyed(test):
        rows=test["rows"]
        d={(r["group"],r["char"],r["sha256"]):r for r in rows}
        if not rows or len(d)!=len(rows):
            raise ValueError("样本列表为空或存在重复")
        return d
    a,b=keyed(baseline),keyed(new)
    if a.keys()!=b.keys():
        raise ValueError("抽查的样本版本不同")
    lost=[]
    rejected={"rejected","crossing_before"}
    groups={key[0]for key in a}
    if not rejected|{"confirmed","crossing_approved"}<=groups:
        raise ValueError("缺少人工对照组")
    for key,row in a.items():
        right=b[key]
        if row["focus"]!=right["focus"]:
            raise ValueError("人工指定笔号改变")
        if key[0] in rejected:
            gone=set(row["target_hits"])-set(right["target_hits"])
            if gone or (row["events"] and not right["events"]):
                lost.append([key[1],sorted(gone)])
        elif not row["events"] and right["events"]:
            lost.append([key[1],"新误拦"])
    return lost



INDEPENDENT="saved-vectors-v1"


def comparison(previous,legacy,proposed):
    """Record actual old and new errors in matching sample versions.

    Legacy replay used borrowed classification metadata for some samples.
    The target list and all old signatures must still match. Requiring the
    full list of labelled rejections also covers missing legacy detections.
    """
    if legacy.get("missing")!=[]:
        raise ValueError("旧门禁回放缺失样本")
    lost=regressions(previous,proposed)
    if lost:
        raise ValueError(f"历史样本新增误拦或漏检 {lost}")
    def key(row):
        return row["group"],row["char"],row["sha256"]
    prior={key(r):r for r in previous["rows"]}
    replay={key(r):r for r in legacy["rows"]}
    if len(replay)!=len(legacy["rows"]) or prior.keys()!=replay.keys():
        raise ValueError("旧门禁与独立验收回放的字或版本不同")
    stats={}
    extra=[]
    for row in proposed["rows"]:
        name=key(row)
        old=replay[name]
        if row["focus"]!=old["focus"]:
            raise ValueError("旧门禁回放的目标笔号不符")
        rejected=row["group"] in ("rejected","crossing_before")
        stats_group=stats.setdefault(row["group"],dict(
            glyphs=0,legacy_flags=0,legacy_hits=0,legacy_misses=0,legacy_unrelated=0,
            previous_flags=0,combined_flags=0,targets=0,flags=0,hits=0,misses=0,
            missed_glyphs=0,false_positives=0,legacy_new_flags=0))
        prior_hit=bool(prior[name]["events"])
        before=bool(old["verdict"]!="machine_pass" or old["issues"])
        flagged=bool(row["events"])
        targets=set(row["focus"])
        old_hits=set(old["target_hits"])
        hits={n for event in row["events"]for n in event["strokes"]}&targets
        if hits!=set(row["target_hits"]) or not old_hits<=targets:
            raise ValueError("命中统计与实际证据不一致")
        if rejected and (not flagged or targets-hits):
            raise ValueError("驳回样本或具体笔号漏检 "+row["char"])
        if not rejected and flagged and not before:
            extra.append(row["char"])
        for field,value in dict(glyphs=1,legacy_flags=before,legacy_hits=len(old_hits),
                legacy_misses=len(targets-old_hits),legacy_unrelated=bool(before and targets and not old_hits),
                previous_flags=prior_hit,combined_flags=bool(prior_hit or before),
                targets=len(targets),flags=flagged,hits=len(hits),misses=len(targets-hits),
                missed_glyphs=rejected and not flagged,false_positives=not rejected and flagged,
                legacy_new_flags=not rejected and flagged and not before).items():
            stats_group[field]+=int(value)
    if stats["crossing_approved"]["flags"]:
        raise ValueError("用户确认的交叉稿误拦")
    if stats["confirmed"]["flags"]>stats["confirmed"]["legacy_flags"]:
        raise ValueError("误拦增加")
    return dict(counts=stats,additional_confirmed=extra)


def active_mode(base,active,stamp):
    """Check release records once per inventory sweep. Fail closed on change."""
    if not active.get("mode"):
        return False
    if active.get("mode")!=INDEPENDENT:
        return None
    name=active.get("sample")
    audit=active.get("comparison",{})
    counts=audit.get("counts",{})
    if not name or Path(name).name!=name or not active.get("version"):
        return None
    for group in ("rejected","crossing_before"):
        item=counts.get(group,{})
        if (not item.get("glyphs") or item.get("flags")!=item["glyphs"]
                or not item.get("targets") or item.get("hits")!=item["targets"]):
            return None
    if (counts.get("crossing_approved",{}).get("flags")!=0
            or not counts.get("confirmed",{}).get("glyphs")):
        return None
    # The old QA is an activation benchmark only. A deployed independent
    # checker never opens the old cuts or their diagnostic reports.
    path=base/"contrast"/(name+".json")
    if (not active.get("legacy_sha256") or not active.get("sample_sha256")
            or signature(path,stamp(path))!=active["sample_sha256"]):
        return None
    return True
