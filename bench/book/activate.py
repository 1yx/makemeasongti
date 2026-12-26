"""Activate only the report that was evaluated on the labelled hold-out.

Run as a module from the repository root. Retain all past comparisons under
contrast/. Activation changes the joined progress view, not the underlying
checks or the status of any hand-reviewed sample.
"""
from hashlib import sha256
import argparse
import os
import shutil
from pathlib import Path
from bench.book.contrast import evaluate
from bench.book.witness import read, save, version, test_record, PROOF
from bench.book.qualification import regressions,comparison,INDEPENDENT
from bench.book.artifacts import file_key


def activate(label,previous,prepared=PROOF,independent=False):
    if not label or Path(label).name!=label or label in (".",".."):
        raise ValueError("无效的报告名")
    active=Path("witness-active.json")
    previous_state=read(active) if active.is_file() else {}
    if previous_state.get("mode")==INDEPENDENT:
        independent=True
    last=previous_state.get("sample")
    if last and last not in previous:
        previous=list(previous)+[last]
    records=read(prepared.with_suffix(".json"))
    inventory=read("input.json")
    expected=version()
    if records["version"]!=expected or records["counts"]["checked"]!=len(inventory):
        raise ValueError("需按当前版本跑完整表")
    files=read("manifest.json")
    if list(inventory)!=list(files):
        raise ValueError("冻结成稿顺序与字表不同")
    clean=0
    for k,path in files.items():
        name=file_key(k)+".json"
        version_hash=sha256(Path(path).read_bytes()).hexdigest()
        report=read(prepared/name)
        if (report.get("version")!=expected or report.get("sha256")!=version_hash
                or set(report.get("inputs",{}))!={"inspection","screen","quad","kage-check"}):
            raise ValueError("检查未完成或版本不符 "+k)
        for kind,h in report["inputs"].items():
            if not h or sha256((Path(kind)/name).read_bytes()).hexdigest()!=h:
                raise ValueError("上游检查已被替换 "+k)
        if independent:
            original=Path("data/font-inputs")/f"{ord(k):x}.json"
            mask=Path("masks")/name
            if (sha256(original.read_bytes()).hexdigest()!=report.get("original")
                    or sha256(mask.read_bytes()).hexdigest()!=report.get("masks")):
                raise ValueError("原墨或对照字体已变更 "+k)
            if not report["issues"]:
                norm=report.get("norm",{})
                if (not report.get("trajectory") or report.get("points")!=len(norm.get("code",""))
                        or not report.get("points") or any(report.get("screen",{}).get(v,{}).get(d)!=0
                             for v in ("area","normal")for d in ("loss","added"))):
                    raise ValueError("缺少必要证据 "+k)
        clean+=not report["issues"]
    if clean!=records["counts"]["clean"]:
        raise ValueError("复验汇总不符")
    file=Path("contrast")/(label+".json")
    if file.exists():
        raise ValueError("历史抽查须保留，请使用新的名称")
    evaluate(label,test_record)
    fresh=read(file)
    comparisons={}
    for other in previous:
        old=read(Path("contrast")/(other+".json"))
        lost=regressions(old,fresh)
        if lost:
            raise ValueError(f"相比 {other} 新增漏检或误拦 {lost}")
        comparisons[other]=old["counts"]
    state=dict(version=expected,sample=label,counts=fresh["counts"],
               sample_sha256=sha256(file.read_bytes()).hexdigest(),baselines=comparisons)
    if independent:
        if not last:
            raise ValueError("独立验收需要可比较的上一版")
        old=Path("contrast")/(last+".json")
        if sha256(old.read_bytes()).hexdigest()!=previous_state.get("sample_sha256"):
            raise ValueError("上次启用的对照样本被修改")
        replay=Path("contrast/legacy/rows.json")
        state.update(mode=INDEPENDENT,comparison=comparison(read(old),read(replay),fresh),
                     legacy_sha256=sha256(replay.read_bytes()).hexdigest())
        print("验证历史对照",state["comparison"],flush=True)
    if prepared!=PROOF:
        if prepared.parent!=PROOF.parent or not prepared.name.startswith("witnesses-"):
            raise ValueError("待启用的验收记录目录无效")
        backup=Path("contrast")/("retired-"+label)
        backup.mkdir()
        shutil.copyfile(active,backup/active.name)
        moves=[]
        try:
            # Archive the old snapshots and publish the new set only after
            # *all* coverage and hold-out checks. Roll back partial renames.
            for src,target in ((PROOF,backup/PROOF.name),
                    (PROOF.with_suffix(".json"),backup/"summary.json"),
                    (prepared,PROOF),
                    (prepared.with_suffix(".json"),PROOF.with_suffix(".json"))):
                src.rename(target)
                moves.append((src,target))
            save(active,state)
        except BaseException:
            for src,target in reversed(moves):
                target.rename(src)
            raise
    else:
        save(active,state)
    print("启用交叉复验",state["version"])


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("book",type=Path)
    cli.add_argument("label")
    cli.add_argument("--compare",nargs="+",default=["initial"])
    cli.add_argument("--prepared",type=Path,default=PROOF)
    cli.add_argument("--independent",action="store_true")
    opt=cli.parse_args()
    os.chdir(opt.book)
    activate(opt.label,opt.compare,opt.prepared,opt.independent)
