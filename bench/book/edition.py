"""Freeze the CSV-ordered, versioned glyphs. Unresolved items stay visible."""
import argparse
import csv
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import shutil

from bench.book.current import Inventory,stamp
from bench.book.qualification import active_mode,qualify
from bench.book.artifacts import file_key


def read(p):
    return json.loads(p.read_bytes())


def dump(row):
    return json.dumps(row, ensure_ascii=False, separators=(",",":"), allow_nan=False)


def checksum(path):
    return sha256(path.read_bytes()).hexdigest()


def publish(book, name, frozen=None, require_pass=False):
    book=book.resolve()
    dest=book/"editions"/name
    if dest.exists() or dest.parent!=book/"editions" or name in (".",".."):
        raise ValueError("请提供新的版本目录名")
    latest=Inventory(book)
    table=latest.order
    publication=book/"witness-active.json"
    active=read(publication)
    version=active.get("version")
    if active_mode(book,active,stamp) is not True:
        raise ValueError("需先通过独立验收的回归对照")
    paths=latest.candidates()
    if latest.conflicts:
        raise ValueError("有尚未合并的版本冲突")
    if frozen:
        selected={k:Path(v)for k,v in read(frozen).items()}
        if require_pass and selected!=paths:
            raise ValueError("稿件已修订，请先复验全部新版")
        paths=selected
    if list(paths)!=list(table):
        raise ValueError("成稿不全或顺序与原始字表不一致")
    dest.parent.mkdir(exist_ok=True)
    tmp=Path(tempfile.mkdtemp(dir=dest.parent,prefix="tmp-"))
    try:
        write_edition(book,name,latest,table,paths,active,tmp,require_pass)
        if read(publication)!=active:
            raise ValueError("定稿期间验收版本已更换")
        if require_pass and (latest.candidates()!=paths or latest.conflicts):
            raise ValueError("定稿期间有新稿待查")
        tmp.rename(dest)
    except BaseException:
        shutil.rmtree(tmp,ignore_errors=True)
        raise
    print(read(dest/"summary.json"),flush=True)


def write_edition(book,name,latest,table,paths,active,tmp,require_pass):
    (tmp/"glyphs").mkdir()
    version=active["version"]
    refs=read(book/"order-reference.json")["codes"]
    plan=latest.plan
    for path,signature in plan["hashes"].items():
        if path.endswith((".csv",".tsv")) and checksum(Path(path))!=signature:
            raise ValueError("字表来源与冻结快照不一致")
    index={}
    checks=Counter()
    counts=Counter()
    ambiguous={}
    issues=Counter()
    references=Counter()
    (tmp/"evaluation.json").write_text(dump(active))
    with ((tmp/"graphics.txt").open("w",encoding="utf-8") as text,
          (tmp/"evidence.jsonl").open("w",encoding="utf-8") as proof,
          (tmp/"pending.csv").open("w",newline="",encoding="utf-8-sig") as pending):
        sheet=csv.writer(pending)
        sheet.writerow(["字","码位","笔数","笔顺码","待核问题","证据中涉及的笔号","成稿 SHA-256"])
        for k,item in table.items():
            src=paths[k]
            raw=src.read_bytes()
            h=sha256(raw).hexdigest()
            glyph=json.loads(raw)
            code=item["official"] or refs[k]
            n=len(code)
            if (glyph["char"]!=k or len(glyph["strokes"])!=n or len(glyph["medians"])!=n or
                    any(not s.strip() or len(m)<2 for s,m in zip(glyph["strokes"],glyph["medians"]))):
                raise ValueError("字、笔顺码、轮廓或中线数量不一致 "+k)
            if item["count"]!=n:
                ambiguous[k]=[item["count"],n]
            filename=file_key(k)+".json"
            f=book/"witnesses"/filename
            saved=f.read_bytes()
            record=json.loads(saved)
            valid,ready,trace=qualify(book,version,k,filename,src,h,stamp,independent=True)
            if (not ready or record.get("version")!=version or record.get("sha256")!=h
                    or record.get("norm",{}).get("code")!=code or f.read_bytes()!=saved):
                raise ValueError("复验数据与本次稿件不符 "+k)
            checked={**record["inputs"],"witnesses":sha256(saved).hexdigest()}
            checks.update(checked.keys())
            if checksum(src)!=h:
                raise ValueError("定稿期间发生并发修订 "+k)
            status="已通过" if valid else "待复核"
            if valid:
                references[record["trajectory"].split("/")[0]]+=1
            else:
                reasons=sorted({e["kind"] for e in record["issues"]})
                if not reasons:
                    reasons=["证据不足"]
                strokes=sorted({n for e in record["issues"] for n in e["strokes"]})
                issues.update(reasons)
                sheet.writerow([k,f"U+{ord(k):04X}",n,code,"、".join(reasons),
                                "、".join(map(str,strokes)),h])
            proof.write(dump(dict(char=k,status=status,checks=record))+"\n")
            counts[status]+=1
            key=f"{ord(k):x}"
            (tmp/"glyphs"/(key+".json")).write_bytes(raw)
            index[k]=dict(codepoint=key,sha256=h,count=n,seq=code,csv=item["count"],status=status,
                          reference="GF0023" if item["official"] else "order.tsv",
                          checks=checked,source=str(src.relative_to(book.parent.parent)),
                          trajectory=record["trajectory"] if trace else None,
                          pending=[dict(kind=r["kind"],strokes=r["strokes"])for r in record["issues"]])
            text.write(dump(glyph)+"\n")
    if ambiguous!=plan["conflicts"]:
        raise ValueError("与冻结笔数差异清单不符")
    if counts["已通过"]==len(table):
        state="已通过"
    else:
        if require_pass:
            raise ValueError(f"另有 {counts['待复核']} 字待复核")
        state="含待复核稿"
    summary=dict(edition=name,state=state,total=len(index),strokes=sum(x["count"] for x in index.values()),
                 counts=counts,checks=checks,by_codepoint=True,conflicts=ambiguous,
                 file_sha256=checksum(tmp/"graphics.txt"),traces=references,
                 proof_sha256=checksum(tmp/"evidence.jsonl"),version=version,
                 issues=issues,input_sha256={Path(k).name:v for k,v in plan["hashes"].items()
                                            if k.endswith((".csv",".tsv"))})
    (tmp/"summary.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2))
    (tmp/"index.json").write_text(dump(index))
    (tmp/"characters.txt").write_text("".join(index))
    viewer=Path(__file__).with_name("viewer.html")
    if viewer.exists():
        shutil.copyfile(viewer,tmp/"index.html")
        catalogue={k:{name:entry[name]for name in ("seq","reference","trajectory","status")}
                   for k,entry in index.items()}
        (tmp/"catalogue.json").write_text(dump(catalogue),encoding="utf-8")
    # Round trip both representations and the exact order of the user's CSV.
    with ((tmp/"graphics.txt").open(encoding="utf-8") as rows,
          (tmp/"evidence.jsonl").open(encoding="utf-8")as proofs):
        for (k,entry),line,report in zip(index.items(),rows,proofs,strict=True):
            data=json.loads(report)
            if (data["char"]!=k or data["checks"]["sha256"]!=entry["sha256"]
                    or data["status"]!=entry["status"]):
                raise ValueError("导出的逐字核验版本不一致 "+k)
            path=tmp/"glyphs"/(entry["codepoint"]+".json")
            if not (checksum(path)==entry["sha256"] and read(path)==json.loads(line)
                    and json.loads(line)["char"]==k):
                raise ValueError("导出双向验证失败 "+k)
    if len(list((tmp/"glyphs").glob("*.json")))!=len(table):
        raise ValueError("码位文件数与原表不符")
    if len(index)!=sum(counts.values()) or sum(references.values())!=counts["已通过"]:
        raise ValueError("导出汇总和逐字验收数不符")


if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("book",type=Path)
    ap.add_argument("name")
    ap.add_argument("--frozen",type=Path,help="按已签名的清单导出可追溯快照")
    ap.add_argument("--require-pass",action="store_true",help="只有全表当前版本均通过时才发布")
    opts=ap.parse_args()
    publish(opts.book,opts.name,opts.frozen,opts.require_pass)
