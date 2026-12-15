"""Compare two independent Pi prescreens on identical candidate images."""

import hashlib
import html
import json
import sys
from pathlib import Path

from pi_trial import sample


def compare(base):
    directory = base / "pi-kaishu"
    details = []
    cards = []
    for r in sample(base):
        k = r["char"]
        row = dict(char=k, different=r["bad_slots"])
        old_img = None
        panels = []
        for view, sub in [("plain", "pi-read"), ("reference", "pi-kaishu")]:
            root = base / sub
            rec = json.loads((root / f"{k}.json").read_text())
            assert rec["binding"]["glyph"] == r["sha256"]
            assert rec["read"]["image_received"]
            png = (root / "images" / f"{k}.png").read_bytes()
            assert hashlib.sha256(png).hexdigest() == rec["image"]
            if old_img is not None:
                assert old_img == png
            old_img = png
            if view == "reference":
                row["has_reference"] = bool(rec["binding"]["reference"])
                if row["has_reference"]:
                    assert rec["reference_read"]["image_received"]
                    assert (
                        rec["reference_image"]
                        == hashlib.sha256(
                            (root / "images" / f"{k}-楷.png").read_bytes()
                        ).hexdigest()
                    )
            notes = rec["issues"]
            affected = sorted(map(int, notes))
            row[view] = dict(
                verdict=rec["verdict"],
                flagged=affected,
                hit=sorted(set(affected) & set(row["different"])),
                issues=notes,
            )
            flag = {"pass": "通过", "fail": "判错", "unsure": "不确定"}[rec["verdict"]]
            name = "宋体单独预审" if view == "plain" else "附楷体参考"
            panels.append(
                "<article><b>"
                + name
                + "　"
                + flag
                + "</b>"
                + "".join(
                    f"<p>第 {s} 笔　{html.escape(t)}</p>" for s, t in notes.items()
                )
                + "</article>"
            )
        details.append(row)
        slots = "、".join(map(str, row["different"])) or "无"
        refimg = (
            f'<a href="images/{k}-楷.png"><img loading="lazy" src="images/{k}-楷.png"></a>'
            if row["has_reference"]
            else "<div>缺少参考</div>"
        )
        cards.append(
            f'<details id="{k}"><summary>{k}　差异笔号　{slots}　　{row["plain"]["verdict"]} → {row["reference"]["verdict"]}</summary><section>'
            + "".join(panels)
            + "</section>"
            + f'<section><a href="images/{k}.png"><img loading="lazy" src="images/{k}.png"></a>'
            + refimg
            + "</section></details>"
        )
    summary = {"paired": sum(r["has_reference"] for r in details)}
    head = ""
    for view, title in [("plain", "单独看宋体"), ("reference", "附楷体参考")]:
        stats = {}
        for group, cond in [
            ("flagged", lambda r: r["different"] and r[view]["flagged"]),
            ("localized", lambda r: r[view]["hit"]),
            ("control_flagged", lambda r: not r["different"] and r[view]["flagged"]),
            ("missed", lambda r: r["different"] and not r[view]["flagged"]),
        ]:
            stats[group] = "".join(r["char"] for r in details if cond(r))
        stats["slot_hits"] = sum(len(r[view]["hit"]) for r in details)
        stats["flag_count"] = sum(len(r[view]["flagged"]) for r in details)
        summary[view] = stats
        head += f"<p>{title}　标记差异字 {len(stats['flagged'])} / 15　命中差异笔号 {len(stats['localized'])} 字　标记对照字 {len(stats['control_flagged'])} / 15</p>"
    print(summary)
    (directory / "trial.json").write_text(
        json.dumps(dict(summary=summary, rows=details), ensure_ascii=False, indent=2)
    )
    (directory / "index.html").write_text(
        """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pi 宋楷对照</title>
    <style>body{font:16px/1.6 system-ui;background:#f5f5f1;color:#173f44;width:94%;max-width:1400px;margin:30px auto}details{background:white;border-radius:10px;margin:10px 0;padding:12px}summary{font-size:19px;cursor:pointer}section{display:grid;grid-template-columns:1fr 1fr;gap:15px;margin:10px auto}article{background:#ecf5f4;padding:14px}img{width:100%}small{color:#53635e}@media(max-width:700px){section{grid-template-columns:1fr}}</style><h1>Pi 视觉预审 · 楷体参考实验</h1>"""
        + head
        + """<small>30 字配对试验。标记包括判错和不确定。两轮独立调用，模型输出与分批方式可能影响结果。差异按宋体确认稿的逐笔交并比和方向计算，差异不等于人工定错。点击图片查看原图。楷体来自 <a href="https://github.com/skishore/makemeahanzi">Make Me a Hanzi</a>。</small>"""
        + "".join(cards)
        + """<script>for (const d of document.querySelectorAll('details')) if(d.id===decodeURIComponent(location.hash.slice(1)))d.open=true</script>"""
    )


if __name__ == "__main__":
    compare(Path(sys.argv[1]))
