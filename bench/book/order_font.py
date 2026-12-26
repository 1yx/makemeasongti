"""Locate native outline return wedges, in the original font, with no segmentation input."""
from argparse import ArgumentParser
from multiprocessing import Pool
from pathlib import Path

from order_evidence import notches, read, save, sha


def scan(path):
    source = read(path)
    if int(path.stem, 16) != ord(source["char"]):
        raise ValueError("原字与路径不一致 " + str(path))
    findings = notches(source["path"])
    if findings:
        return source["char"], dict(
            font_file=source["font_file"], font_sha256=source["font_sha256"],
            outline_sha256=source["hash"], marks=findings,
            observation="原字横竖边交接处有微小折返。深度按 100px 字框计算，是否属于字体缺陷待定。",
        )
    return source["char"], None


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--book", type=Path, default=Path("build/book_11062"))
    parser.add_argument("--jobs", type=int, default=2)
    args = parser.parse_args()
    book = args.book
    out = book / "order"
    codes = read(book / "input.json")
    files = [book/f"data/font-inputs/{ord(k):x}.json" for k in codes]
    seen = set()
    records = {}
    with Pool(args.jobs) as workers:
        for k, result in workers.imap(scan, files, chunksize=48):
            seen.add(k)
            if result:
                records[k] = result
            if len(seen) % 1000 == 0:
                print(len(seen), len(records), flush=True)
    if seen != set(codes):
        raise ValueError("目标字与字体输入不一致")
    outfile = out/"font_all.json"
    save(outfile, records)
    stats = dict(
        scanned=len(seen), flagged=len(records), findings=sum(len(r["marks"]) for r in records.values()),
        max_depth_px=max((v["depth_px"] for r in records.values() for v in r["marks"]), default=0),
        method="检查至少 26 个字体单位的横竖直边末端短折返，深度 0.5 至 8 个字体单位，折返跨度小于 11 个单位。仅记录原轮廓证据。",
        input_sha256=sha(book/"input.json"), records_sha256=sha(outfile),
    )
    save(out/"font_summary.json", stats)
    print(stats)


if __name__ == "__main__":
    main()
