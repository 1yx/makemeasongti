"""Replay signed corrections as external data. Never infer a new cut by character."""
from pathlib import Path
import json

from bench.book.review_evidence import OUT, ROOT, read, saved, sha, subset


def emit():
    target = OUT / "glyphs"
    target.mkdir(parents=True, exist_ok=True)
    rows = subset()
    edits = read(Path(__file__).with_name("review_edits.json"))
    catalog = read(ROOT / "data/catalog.json")["characters"]
    if edits.keys() - rows.keys():
        raise ValueError("修订稿含本轮以外的字")
    for k in rows:
        path = saved(k, rows)
        raw = path.read_bytes()
        g = json.loads(raw)
        if not (k == g["char"] and len(g["strokes"]) == len(g["medians"]) == len(catalog[k]["sequence"])):
            raise ValueError(f"笔数、笔序或字头不匹配 {k}")
        edit = edits.get(k)
        if edit:
            if sha(raw) != edit["base_sha256"]:
                raise ValueError(f"原稿已变更 {k}")
            archive = edit.get("restored_from")
            if archive and sha(Path(archive).read_bytes()) != edit["archive_sha256"]:
                raise ValueError(f"历史稿已变更 {k}")
            for key, item in edit["changes"].items():
                i = int(key) - 1
                if not 0 <= i < len(g["strokes"]) or not item["path"] or len(item["median"]) < 2:
                    raise ValueError(f"无效修订 {k} {key}")
                g["strokes"][i], g["medians"][i] = item["path"], item["median"]
            raw = json.dumps(g, ensure_ascii=False, separators=(",",":")).encode()
        dst = target / f"{k}.json"
        if not dst.exists() or dst.read_bytes() != raw:
            tmp = dst.with_suffix(".tmp")
            tmp.write_bytes(raw)
            tmp.replace(dst)
    if {f.stem for f in target.glob("*.json")} != rows.keys():
        raise ValueError("本轮文件范围不符")
    print(f"本轮 {len(rows)} 字，变更 {len(edits)} 字，涉及 {sum(len(x['changes']) for x in edits.values())} 笔")


if __name__ == "__main__":
    emit()
