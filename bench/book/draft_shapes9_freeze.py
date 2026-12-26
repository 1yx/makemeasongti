"""Check the reproducibility of external references before comparing any draft."""
from collections import defaultdict
from pathlib import Path
from hashlib import sha256
from draft_shapes9 import OUT,read,write,sig,file_key,external


def freeze():
    index=read(OUT/"index.json")
    source=read(OUT/"sources.json")
    sheets=read(OUT/"external-sheets.json")
    for path,h in source["files"].items():
        assert sig(Path(path))==h,path
    assert set(index)==set(read(OUT/"worklist.json"))==set(sheets)
    history=defaultdict(dict)
    checks={}
    for k,d in index.items():
        key=file_key(k)
        g=read(OUT/d["path"])
        proof=read(OUT/d["origin"])
        note=OUT/f"external-reviews/{key}.json"
        info=read(note)
        assert k==g["char"]==proof["char"]==info["char"]
        assert d["path"]==f"reference/{key}.json"and d["origin"]==f"origin/{key}.json"
        assert d["sha256"]==sig(OUT/d["path"])==sheets[k]["raw"]
        assert sig(OUT/sheets[k]["path"])==sheets[k]["sha256"]
        assert d["origin_sha256"]==sig(OUT/d["origin"])
        assert d["count"]==len(g["strokes"])==len(g["medians"])==len(proof["slots"])==len(d["code"])
        assert d["code"]==proof["ref_code"]
        assert proof["source_files_sha256"]==sig(OUT/"sources.json")
        assert info["strokes"]==list(range(1,d["count"]+1))
        for i,t in enumerate(proof["slots"],1):
            assert i==t["pen"]
            row=external(t["char"])
            assert len(g["medians"][i-1])>=2 and g["strokes"][i-1]
            if "line"in t:
                entry=row["examples"][t["method"]]
                assert all(entry[key]==t[key]for key in ("line","sha256","path")if key in t)
                assert entry["path"]==t["file"]and t["slot"]<=len(entry["medians"])
                history[t["file"]][t["line"]]=t["sha256"]
            if "serial"in t:
                assert row["gf"]["id"]==t["serial"]and row["red"]["page"]==t["page"]
                assert row["gf"]["code"][t["slot"]-1]==d["code"][i-1]
        checks[k]=dict(**d,source_glyph_key=key,review_sha256=sig(note),plate=sheets[k])
    for filename,expected in history.items():
        found={}
        with Path(filename).open("rb")as f:
            for lineno,line in enumerate(f,1):
                if lineno in expected:found[lineno]=sha256(line.strip()).hexdigest()
        assert expected==found
    release=dict(index_sha256=sig(OUT/"index.json"),sources_sha256=sig(OUT/"sources.json"),
                 routes_sha256=sig(OUT/"routes.json"),total=sum(r["count"]for r in checks.values()),rows=checks)
    write(OUT/"bundle.json",release)
    print("external freeze",len(checks),release["total"],release["index_sha256"],sig(OUT/"bundle.json"))


if __name__=="__main__":
    freeze()
