"""Read the independent printed component codes and G-region structures.

Keep the actual alternative readings. No corrected character list is loaded:
a conflict may be supported only by a decomposition from another publication
and the printed codes of the corresponding regions. The motion of each stroke
still needs an independent geometric comparison in the witness pass.
"""
from collections import Counter
from hashlib import sha256
from pathlib import Path
from bench.book.independent import read,save
from bench.book.kage import digest
from bench.book.region_data import ids_text


def printed_rows(rows):
    result={}
    for index,v in enumerate(rows,1):
        if v["serial"]!=index or v["seq"]!=str(index):
            raise ValueError("附录 C 序号不连续")
        ident=v.get("match")
        if not ident or not ident["confident"]:
            continue
        k=ident["dual"]
        if (k in result or ord(k)!=int(ident["u"],16)
                or k.encode("gb18030").hex().upper()!=ident["g"]
                or len(v["code"])!=int(v["ct"]) or set(v["code"])-set("12345")):
            raise ValueError("附录 C 双码、序号或笔画数有误")
        result[k]=dict(code=v["code"],page=v["page"],serial=index,column=v["side"]+1)
    return result


def support(code,record,first,second,composition,printed):
    """Only detached left/right or upper/lower structures with a known prefix.

    A radical number in Annex B may denote a family of glyph variants. Its
    printed outside count fixes the length of the prefix. The complete G
    sequence and either appendix must agree on that boundary. The outside
    strokes are used only for genuine suffixes, never interleaved frames.
    """
    if (not record or not record.get("confident") or not record.get("dual")
            or not first or len(composition)!=3 or composition[0] not in ("⿰","⿱")
            or len(printed)!=len(code)):
        return
    prefix=first["code"]
    tail=record["code"]
    n=record["count"]
    if (not n or n!=len(tail) or n+len(prefix)!=len(code) or not code.startswith(prefix)):
        return
    if prefix+tail==code:
        reason="附录B部外笔序与独立部首笔序"
    elif (second and prefix+second["code"]==code and
          printed==prefix+tail and first.get("official") and second.get("official")):
        reason="大陆字形分解及两部件规范逐笔图"
    else:
        return
    return dict(kind=reason,composition=composition,first=first,second=second,
                outside={name:record[name] for name in ("serial","page","row","column",
                         "radical","radical_no","code","count")},annex_c=printed)


def build():
    folder=Path("external/kage")
    ids_file=folder/"IDS.TXT"
    scan=Path("../reading/codes-full.json")
    original=read("annex-c.json")
    if digest(scan)!=original["recognition_sha256"]:
        raise ValueError("附录 C 原始识别数据已变更")
    parts=printed_rows(read(scan))
    ids=ids_text(ids_file)
    table=read("input.json")
    for k,r in table.items():
        if r["official"]:
            parts[k]=dict(code=r["official"],official=True)
    save("external/printed-components.json",dict(components=parts,ids=ids,
          annex_c=digest(scan),ids_sha256=digest(ids_file),source=original["pdf_sha256"],
          interpreter=sha256(Path(__file__).read_bytes()).hexdigest()))
    b=read("annex-b.json")["rows"]
    author=read("order-reference.json")["codes"]
    report=Counter()
    for k,r in table.items():
        c=original["rows"].get(k)
        if r["official"] or not c or c["code"]==author[k]:
            continue
        form=ids.get(k,"")
        if len(form)!=3:
            report["缺结构"]+=1
            continue
        res=support(author[k],b.get(k),parts.get(form[1]),parts.get(form[2]),form,c["code"])
        report[res["kind"]if res else "证据不足"]+=1
    print(len(parts),len(ids),report)


if __name__=="__main__":
    build()
