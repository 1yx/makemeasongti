"""Pack a local edition and recover the exact per-codepoint files with Python 3.11.

Only published data and verification records are archived. Build caches,
source fonts, other projects and their reference libraries stay outside.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


MEMBERS = ("summary.json", "characters.txt", "graphics.txt", "index.json", "catalogue.json",
           "pending.csv", "evaluation.json", "evidence.jsonl", "index.html")


def read(path):
    return json.loads(path.read_bytes())


def digest(content):
    return sha256(content).hexdigest()


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def validate(root, create=False):
    """Validate all rows without an absolute path, font, network or database."""
    index = read(root / "index.json")
    summary = read(root / "summary.json")
    evaluation = read(root / "evaluation.json")
    catalogue = read(root / "catalogue.json")
    check("".join(index) == (root / "characters.txt").read_text(encoding="utf-8") and
          list(index) == list(catalogue), "清单字序不一致")
    check(len(index) == summary["total"] > 0 and summary["state"] == "已通过" and
          summary["counts"] == {"已通过": len(index)} and not summary["issues"],
          "全量成稿方可封存")
    check(summary["version"] == evaluation["version"], "回归对照版本不符")
    hashes = sha256(), sha256()
    dest = root / "glyphs"
    if create:
        dest.mkdir()
    count = 0
    with (root / "graphics.txt").open("rb") as glyphs, (root / "evidence.jsonl").open("rb") as reports:
        for k, raw, report in zip(index, glyphs, reports, strict=True):
            hashes[0].update(raw)
            hashes[1].update(report)
            row = index[k]
            g, proof = json.loads(raw), json.loads(report)
            checks = proof["checks"]
            n = row["count"]
            check(k == proof["char"] == g["char"] and row["codepoint"] == f"{ord(k):x}" and
                  proof["status"] == row["status"] == "已通过" and not checks["issues"] and
                  checks["version"] == summary["version"] and checks["sha256"] == row["sha256"] and
                  checks["norm"]["code"] == catalogue[k]["seq"] == row["seq"] and
                  len(g["strokes"]) == len(g["medians"]) == len(row["seq"]) == checks["points"] == n,
                  "成稿和验收记录不一致 " + k)
            # The original signed files differ only in whether they retain a final LF.
            content = raw if digest(raw) == row["sha256"] else raw.removesuffix(b"\n")
            check(digest(content) == row["sha256"], "单字文件无法还原 " + k)
            path = dest / (f"{ord(k):x}.json")
            if create:
                with path.open("xb") as file:
                    file.write(content)
            check(path.read_bytes() == content, "单字文件签名不符 " + k)
            count += n
    check(count == summary["strokes"] and len(list(dest.iterdir())) == len(index), "字数或笔数不符")
    check(hashes[0].hexdigest() == summary["file_sha256"] and
          hashes[1].hexdigest() == summary["proof_sha256"], "合卷摘要不符")
    return summary


def pack(root, target):
    validate(root)
    target.parent.mkdir(exist_ok=True, parents=True)
    check(not target.exists(), "归档已存在")
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        draft = Path(tmp) / "edition.zip"
        with ZipFile(draft, "x") as archive:
            for name in MEMBERS:
                info = ZipInfo(name)
                info.external_attr = 0o100644 << 16
                archive.writestr(info, (root / name).read_bytes(), ZIP_DEFLATED, compresslevel=8)
        with ZipFile(draft) as archive:
            check(archive.testzip() is None, "归档校验失败")
        target.hardlink_to(draft)
    print("归档", target, digest(target.read_bytes()))


def restore(archive_file, output):
    check(not output.exists(), "请选用新的还原目录")
    output.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        root = Path(tmp) / "edition"
        root.mkdir()
        with ZipFile(archive_file) as archive:
            check(tuple(archive.namelist()) == MEMBERS, "文件清单不符")
            for name in MEMBERS:
                check(archive.getinfo(name).file_size < 256 * 1024**2, "超过单文件上限")
                with archive.open(name) as src, (root / name).open("xb") as target:
                    shutil.copyfileobj(src, target)
        summary = validate(root, create=True)
        root.rename(output)
    print("还原", output, summary["total"], "字", summary["strokes"], "笔", summary["file_sha256"])


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("command", choices=("pack", "restore", "check"))
    ap.add_argument("source", type=Path)
    ap.add_argument("output", nargs="?", type=Path)
    opts = ap.parse_args()
    if opts.command == "check":
        if opts.output is not None:
            ap.error("check 仅接收一个目录")
        print(validate(opts.source))
    elif opts.output is None:
        ap.error("缺少输出路径")
    elif opts.command == "pack":
        pack(opts.source, opts.output)
    else:
        restore(opts.source, opts.output)


if __name__ == "__main__":
    main()
