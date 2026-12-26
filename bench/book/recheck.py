"""Recompute the evidence for a published edition with initially empty caches."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import sys
from threading import Event

from bench.book.check_progress import follow

from bench.book.artifacts import file_key
from bench.book.edition import checksum, read
from bench.book.independent import save


ROOT = Path(__file__).resolve().parents[2]
STAGES = ("inspection", "screen", "masks", "quad", "kage-check", "witnesses")


def link_sources(book, destination):
    # External pen transcriptions have their own immutable source indexes.
    atlas = read(book / "external/printed/annotated-3.json")
    for name, expected in atlas["versions"].items():
        path = Path(name)
        if (path.is_absolute() or len(path.parts) != 2 or path.parts[0] in ("", ".", "..") or
                path.name not in ("index.json", "sources.json") or
                checksum(book / path) != expected):
            raise ValueError("外部标注来源错误 " + name)
        link = destination / path
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to((book / path).resolve(strict=True))


def prepare(book, edition, destination):
    index = read(edition / "index.json")
    if not index or list(index) != list(read(book / "input.json")):
        raise ValueError("复验字集或顺序不符")
    files = {}
    for k, row in index.items():
        f = edition / "glyphs" / f"{ord(k):x}.json"
        if checksum(f) != row["sha256"] or row["status"] != "已通过":
            raise ValueError("需冻结的全量成稿 " + k)
        files[k] = str(f)
    destination.mkdir(parents=True, exist_ok=False)
    for name in ("input.json", "order-reference.json", "annex-b.json", "annex-c.json",
                 "visible-standard.json", "visible-standard", "order2/vector-aligned",
                 "external", "vendor", "data/catalog.json", "data/kai-patches.json",
                 "data/font-inputs"):
        path = destination / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.symlink_to((book / name).resolve(strict=True))
    link_sources(book, destination)
    (destination / "engine").symlink_to(ROOT / "engine", target_is_directory=True)
    save(destination / "manifest.json", files)


def measure(destination, repo, jobs):
    env = dict(os.environ, PYTHONPATH=str(ROOT), OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1")
    env.pop("BOOK_PROOF", None)

    def run(stage, *args):
        print("开始", stage, flush=True)
        with (destination / (stage + ".log")).open("wb") as log:
            subprocess.run(args, env=env, cwd=destination, check=True, stdout=log,
                           stderr=subprocess.STDOUT)
        print("完成", stage, flush=True)

    def batch(stage, module, *args):
        run(stage, sys.executable, "-u", "-m", "bench.book." + module,
            "manifest.json", *args, "-j", str(jobs))

    def browser():
        run("screen", "node", Path(__file__).with_name("screen.mjs").resolve(),
            "manifest.json", "screen", repo)
        batch("quad", "bulk_quad", "quad")

    with ThreadPoolExecutor(max_workers=2) as pool:
        background = pool.submit(browser)
        batch("inspection", "independent", "inspection")
        batch("kage-check", "kage_check")
        background.result()
    batch("witnesses", "witness")


def compare(edition, destination):
    index = read(edition / "index.json")
    summary = read(edition / "summary.json")
    observed = read(destination / "witnesses.json")
    equal, different = Counter(), Counter()
    for key, item in index.items():
        name = file_key(key) + ".json"
        record = read(destination / "witnesses" / name)
        if record.get("issues") or not record.get("trajectory") or record.get("points") != item["count"]:
            raise ValueError("独立复验出现疑点 " + key)
        for stage in STAGES:
            expected = record["masks"] if stage == "masks" else item["checks"][stage]
            actual = checksum(destination / stage / name)
            if actual != expected:
                different[stage] += 1
            else:
                equal[stage] += 1
    result = dict(edition=edition.name, total=len(index), equal=equal, different=different,
                  evidence=observed)
    save(destination / "comparison.json", result)
    print(result)
    if (different or observed["version"] != summary["version"] or
            observed["counts"]["checked"] != len(index) or
            observed["counts"]["clean"] != len(index)):
        raise ValueError("复验记录与冻结版有差异")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("book", type=Path)
    parser.add_argument("edition")
    parser.add_argument("out", type=Path, help="新的工作目录，不能已有缓存")
    parser.add_argument("--repo", type=Path, default=ROOT.parents[1])
    parser.add_argument("--progress", action="store_true", help="向本机看板报告进度")
    parser.add_argument("-j", type=int, default=2, help="每组工作进程数，最多两组并行")
    args = parser.parse_args()
    root = args.book.resolve()
    src = root / "editions" / args.edition
    dest = args.out.resolve()
    if src.parent != root / "editions" or args.edition in ("", ".", "..") or args.j < 1:
        parser.error("版次名或并发数无效")
    prepare(root, src, dest)
    with ThreadPoolExecutor(max_workers=1) as watcher:
        stop = Event()
        status = watcher.submit(follow, dest, root / "progress", stop) if args.progress else None
        try:
            measure(dest, args.repo.resolve(), args.j)
            compare(src, dest)
        finally:
            stop.set()
        if status:
            status.result()
