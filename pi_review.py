"""Render final V2 candidates and get stroke-level visual verdicts from Pi."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from generate import effective_verdict
from engine.ti_checks import endpoint_errors
from engine.outlines import parse, shape

SKILL = Path(".agents/skills/ai-review-glyph-candidates/SKILL.md")
MODEL = "zai-coding-cn/glm-5.4"
REQUEST = "你是多模态模型，可以直接使用 read tool 读取 PNG 图片。必须逐个调用 read 读取下列审图并看图预审。只返回 JSON。文件为 "
RENDER = Path("engine/review-sheet.mjs")


def read(p):
    return json.loads(p.read_text())


def write(p, data):
    p.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=p.parent, delete=False) as tmp:
        json.dump(data, tmp, ensure_ascii=False, indent=2)
    os.replace(tmp.name, p)


GRAPHICS = Path("vendor/makemeahanzi/graphics.txt")
REF_RENDER = Path("engine/reference-sheet.mjs")
REF_PROMPT = SKILL.with_name("reference.md")


def references(chars):
    wanted = set(chars)
    result = {}
    with GRAPHICS.open() as source:
        for line in source:
            data = json.loads(line)
            k = data["character"]
            if (
                k in wanted
                and data["strokes"]
                and len(data["strokes"]) == len(data["medians"])
            ):
                result[k] = data
    return result


def ti_hint(k, names, medians, strategies=(), strokes=()):
    kinds = {s["stroke"]: s["kind"] for s in strategies}
    notes = []
    for i, (name, line) in enumerate(zip(names, medians), 1):
        kind = kinds.get(i)
        if name != "提" and not (name == "横" and kind == "类似提"):
            continue
        if not line or len(line) < 2:
            continue
        start, end = line[0], line[-1]
        dx, dy = end[0] - start[0], end[1] - start[1]
        horizontal = "右" if dx > 0 else "左" if dx < 0 else ""
        vertical = "上" if dy > 0 else "下" if dy < 0 else ""
        direction = horizontal + vertical or "起止重合"
        region = shape(parse(strokes[i - 1])) if i <= len(strokes) else None
        errors = endpoint_errors(line, region)
        note = (
            "、".join(errors) + "，应判 wrong。"
            if errors
            else "请核对两端和整条线的归属。"
        )
        label = f"（{kind}）" if kind else ""
        notes.append(
            f"\n{k} 第{i}笔{name}{label}，宋体实测（右、上为正）绿点{start} → 红点{end}，起止净方向为{direction}。{note}"
        )
    return "".join(notes)


def review_hint(base, k):
    d = read(base / "detail" / f"{k}.json")
    g = read(base / "glyphs" / f"{k}.json")
    return ti_hint(
        k, d["names"], g["medians"], d.get("ti_strategies", []), g["strokes"]
    )


def binding(base, k, model, refs=None, *, evaluate_all=False):
    d = read(base / "detail" / f"{k}.json")
    glyph = (base / "glyphs" / f"{k}.json").read_bytes()
    qa = read(base / "detail" / f"{k}-qa.json")
    v = effective_verdict(k, qa)
    if not evaluate_all and (
        v["verdict"] != "machine_pass" or v["blocking"] or qa.get("ownership_checks")
    ):
        raise ValueError(f"{k} not machine-passed")
    if hashlib.sha256(glyph).hexdigest() != v["glyph_sha256"]:
        raise ValueError(f"{k} changed since machine review")
    g = json.loads(glyph)
    if g["char"] != k or len(d["names"]) != len(g["strokes"]):
        raise ValueError(f"{k} stroke count mismatch")
    sha = lambda x: hashlib.sha256(x).hexdigest()
    record = dict(
        char=k,
        model=model,
        glyph=sha(glyph),
        names=d["names"],
        bridges=sha(json.dumps(d["bridges"]).encode()),
        skill=sha(SKILL.read_bytes()),
        renderer=sha(RENDER.read_bytes()),
        prompt=sha(
            (
                REQUEST
                + ti_hint(
                    k,
                    d["names"],
                    g["medians"],
                    d.get("ti_strategies", []),
                    g["strokes"],
                )
            ).encode()
        ),
    )
    if refs is not None:
        record.update(
            reference=sha(json.dumps(refs[k]).encode()) if k in refs else None,
            reference_prompt=sha(REF_PROMPT.read_bytes()),
            reference_renderer=sha(REF_RENDER.read_bytes()),
        )
    return record


def missing_image(issues):
    # A tool may have returned pixels that the model itself never received.
    return any(
        re.search(
            r"(?:图片?|审图|图像|截图|文件|内容|附件|图形).{0,10}(?:未能?显示|没有显示|未返回|未加载|无法显示|未提供|未收到|未呈现|无法加载|加载失败|读取失败|不可见|未传入|未展示)|(?:未|没|无法|不能|看不)(?:有|能)?(?:看见|看到|读取|读到|收到|查看|显示|获取|加载|访问|见|到).{0,8}(?:审图|图片|图像|截图|文件|附件|图$|图[，。、])",
            t,
        )
        for t in issues.values()
    )


def validate(obj, n):
    if not isinstance(obj, dict):
        raise ValueError("missing verdicts")
    vs = obj.get("verdicts")
    issues = obj.get("issues")
    if (
        not isinstance(vs, list)
        or len(vs) != n
        or not all(x in ("ok", "wrong", "unsure") for x in vs)
    ):
        raise ValueError("invalid stroke verdicts")
    keys = {str(i) for i, v in enumerate(vs, 1) if v != "ok"}
    if (
        not isinstance(issues, dict)
        or set(issues) != keys
        or not all(isinstance(t, str) and t.strip() for t in issues.values())
    ):
        raise ValueError("missing or unexpected stroke evidence")
    if missing_image(issues):
        raise ValueError("Pi reported an unreadable image")
    return dict(
        verdicts=vs,
        issues=issues,
        verdict="fail" if "wrong" in vs else "unsure" if keys else "pass",
    )


def read_response(lines, work, chars):
    expected = {(work / f"{k}.png").resolve(): k for k in chars}
    calls = {}
    evidence = {}
    raw = ""
    for line in lines:
        if not line.strip():
            continue
        e = json.loads(line)
        if e["type"] == "tool_execution_start":
            path = (work / e["args"]["path"]).resolve()
            if e["toolName"] != "read" or path not in expected:
                raise ValueError("unexpected tool or file")
            calls[e["toolCallId"]] = expected[path]
            raw = ""
        elif e["type"] == "tool_execution_end":
            k = calls.pop(e["toolCallId"], None)
            if k is None or e["toolName"] != "read" or e.get("isError", True):
                raise ValueError("unsuccessful Pi read")
            content = e["result"].get("content", [])
            if not any(c.get("type") == "image" and c.get("data") for c in content):
                raise ValueError("Pi read returned no image")
            evidence[k] = dict(tool="read", file=k + ".png", image_received=True)
        elif e["type"] == "message_end" and e["message"]["role"] == "assistant":
            m = e["message"]
            if (
                m.get("stopReason") == "stop"
                and not calls
                and set(evidence) == set(chars)
            ):
                raw = "".join(
                    c["text"] for c in m["content"] if c["type"] == "text"
                ).strip()
    if not raw or calls or set(evidence) != set(chars):
        raise ValueError("Pi must read every image before its final answer")
    return raw, evidence


def image_names(chars, refs):
    return [
        name for k in chars for name in ([k, k + "-楷"] if refs and k in refs else [k])
    ]


def invoke(images, chars, model, refs=None, *, hints=""):
    files = image_names(chars, refs)
    cmd = [
        "pi",
        "-p",
        "--no-session",
        "--no-extensions",
        "--no-skills",
        "--tools",
        "read",
        "--mode",
        "json",
        "--no-mcp",
        "--no-context-files",
        "--no-prompt-templates",
        "--model",
        model,
        "--thinking",
        "low",
        "--system-prompt",
        SKILL.read_text() + ("\n" + REF_PROMPT.read_text() if refs is not None else ""),
    ]
    with tempfile.TemporaryDirectory(prefix="glyph-pi-") as tmp:
        work = Path(tmp)
        for k in files:
            shutil.copyfile(images / f"{k}.png", work / f"{k}.png")
        p = subprocess.run(
            [*cmd, REQUEST + "、".join(k + ".png" for k in files) + hints],
            cwd=tmp,
            capture_output=True,
            text=True,
            timeout=540,
            stdin=subprocess.DEVNULL,
        )
        if p.returncode:
            raise RuntimeError(f"pi exit {p.returncode}: {p.stderr[-240:]}")
        raw, evidence = read_response(p.stdout.splitlines(), work, files)
    if raw.startswith("```") and raw.endswith("```"):
        raw = raw.split("\n", 1)[1][:-3]
    data = json.loads(raw)
    if not isinstance(data, dict) or set(data) != set(chars):
        raise ValueError("character set mismatch")
    return data, evidence


def review(
    base, chars, model=MODEL, batch=3, jobs=1, kaishu=False, *, evaluate_all=False
):
    chars = "".join(dict.fromkeys(chars))
    if not chars:
        return {}
    if not 1 <= batch <= 8 or not 1 <= jobs <= 4:
        raise ValueError("invalid batch or jobs")
    refs = references(chars) if kaishu else None
    root = base / ("pi-kaishu" if kaishu else "pi-read")
    images = root / "images"
    images.mkdir(parents=True, exist_ok=True)
    records = {}
    expected = {
        k: binding(base, k, model, refs, evaluate_all=evaluate_all) for k in chars
    }

    def file(k):
        return root / f"{k}.json"

    def digest(k):
        return hashlib.sha256((images / f"{k}.png").read_bytes()).hexdigest()

    for k in chars:
        if not file(k).exists():
            continue
        try:
            record = read(file(k))
            if (
                record["binding"] == expected[k]
                and (
                    not refs
                    or k not in refs
                    or (
                        record.get("reference_image") == digest(k + "-楷")
                        and record.get("reference_read")
                        == dict(tool="read", file=k + "-楷.png", image_received=True)
                    )
                )
                and record.get("read")
                == dict(tool="read", file=k + ".png", image_received=True)
                and record.get("image")
                == hashlib.sha256((images / f"{k}.png").read_bytes()).hexdigest()
            ):
                records[k] = validate(record, len(expected[k]["names"]))
        except (ValueError, KeyError, OSError, TypeError):
            pass
    todo = "".join(k for k in chars if k not in records)
    if todo:
        subprocess.run(["node", str(RENDER), str(base), str(images), todo], check=True)

        with_refs = "".join(k for k in todo if refs and k in refs)
        if with_refs:
            for k in with_refs:
                write(images / f"{k}-楷.json", refs[k])
            subprocess.run(
                ["node", str(REF_RENDER), str(base), str(images), with_refs], check=True
            )

    def process(group, retry_once=True):
        digests = {
            k: hashlib.sha256((images / f"{k}.png").read_bytes()).hexdigest()
            for k in image_names(group, refs)
        }
        try:
            hints = "".join(review_hint(base, k) for k in group)
            data, evidence = invoke(images, group, model, refs, hints=hints)
            result = {k: validate(data[k], len(expected[k]["names"])) for k in group}
        except (ValueError, RuntimeError, subprocess.TimeoutExpired) as e:
            print(
                "Pi review unavailable",
                group,
                "timeout" if isinstance(e, subprocess.TimeoutExpired) else str(e)[:220],
                flush=True,
            )
            if len(group) > 1 and isinstance(e, ValueError):
                for k in group:
                    process(k)
            elif len(group) == 1 and retry_once and isinstance(e, ValueError):
                process(group, False)
            return
        if any(digest(name) != sha for name, sha in digests.items()):
            raise ValueError("image changed during review")
        for k, r in result.items():
            if (
                expected[k] != binding(base, k, model, refs, evaluate_all=evaluate_all)
                or digests[k]
                != hashlib.sha256((images / f"{k}.png").read_bytes()).hexdigest()
            ):
                raise ValueError("candidate or image changed during review " + k)
            write(
                file(k),
                dict(
                    binding=expected[k],
                    image=digests[k],
                    read=evidence[k],
                    reference_read=evidence.get(k + "-楷"),
                    reference_image=digests.get(k + "-楷"),
                    batch=group,
                    **r,
                ),
            )
            records[k] = r
        print("Pi", group, [r["verdict"] for r in result.values()], flush=True)

    with ThreadPoolExecutor(jobs) as executor:
        list(
            executor.map(
                process, [todo[i : i + batch] for i in range(0, len(todo), batch)]
            )
        )
    return {k: records[k] for k in chars if k in records}


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("base", type=Path)
    p.add_argument("chars")
    p.add_argument(
        "--evaluate-all",
        action="store_true",
        help="Include review and blocked candidates for benchmarking only. No promotion.",
    )
    p.add_argument("--kaishu", action="store_true")
    p.add_argument("--model", default=MODEL)
    p.add_argument("--batch", type=int, default=3)
    p.add_argument("-j", type=int, default=1)
    a = p.parse_args()
    result = review(
        a.base, a.chars, a.model, a.batch, a.j, a.kaishu, evaluate_all=a.evaluate_all
    )
    print(
        {
            v: "".join(k for k, r in result.items() if r["verdict"] == v)
            for v in ["pass", "fail", "unsure"]
        }
    )
    if set(a.chars) != result.keys():
        raise SystemExit("Incomplete Pi review. Rerun to retry missing characters.")
