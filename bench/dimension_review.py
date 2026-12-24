"""Loopback-only editor for one generated dimensions report."""

import argparse
import json
import os
import tempfile
import sys
from threading import Lock
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
ATLAS = "data/candidates/stroke_atlas/"
MARKER = '<script id="dataset" type="application/json">'


def write_json(dest, data):
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(
                (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()
            )
            f.flush()
            os.fsync(f.fileno())
            f.close()
            os.replace(tmp, dest)
        finally:
            tmp.unlink(missing_ok=True)

RECUT = "data/candidates/rejected_recut/index.html"


class StrokeReviews:
    def __init__(self, page, dest):
        self.page, self.dest = page, dest
        self.lock = Lock()

    def sync(self, change=None):
        with self.lock:
            saved = json.loads(self.dest.read_text()) if self.dest.exists() else {}
            if change is None:
                return saved
            if not isinstance(change, dict) or type(change.get("approved")) is not bool:
                raise ValueError("无效审核状态")
            key = change["key"]
            if not isinstance(key, str):
                raise ValueError("无效笔号")
            # Validate against the published new outline, even for an old browser tab.
            payload = self.page.read_text().partition('<script type="application/json" id="recutData">')[2].partition("</script>")[0]
            for row in json.loads(payload):
                for i, check in enumerate(row["b"]["checks"], 1):
                    if key != f"{row['k']}-{i}":
                        continue
                    fp = check["fingerprint"]
                    if fp != change["fingerprint"]:
                        raise ValueError("轮廓已更新，请刷新后复核")
                    if change["approved"]:
                        saved[key] = dict(name=check["name"], fingerprint=fp, approved=True)
                    elif saved.get(key, {}).get("fingerprint") == fp:
                        del saved[key]
                    write_json(self.dest, saved)
                    return saved
            raise ValueError("回归集中没有这笔")


class Review:
    def __init__(self, page, dest):
        self.lock = Lock()
        self.page = page.read_bytes()
        payload = self.page.decode().split(MARKER, 1)[1].split("</script>", 1)[0]
        self.meta = json.loads(payload)
        self.version = sha256(payload.encode()).hexdigest()
        self.dest = dest
        self.dest.parent.mkdir(exist_ok=True, parents=True)
        if not dest.exists():
            self.write(dict(batch=self.meta["batch"], strokes={}, rejected={}))
        self.sync = None
        self.read()

    def connect_atlas(self, out):
        sys.path.insert(0, str(ROOT))
        from bench.atlas_sync import AtlasSync

        self.sync = AtlasSync(out)
        self.sync.publish(self.read())
        self.review_stamp = self.dest.stat().st_mtime_ns

    def state(self, revision):
        with self.lock:
            sync = self.sync
            if not sync:
                return {}
            if (sync.out / "atlas.js").stat().st_mtime_ns != sync.stamp:
                self.connect_atlas(sync.out)
                sync = self.sync
            if self.dest.stat().st_mtime_ns != self.review_stamp:
                sync.publish(self.read())
                self.review_stamp = self.dest.stat().st_mtime_ns
            if sync.revision == revision:
                return {}
            return dict(
                revision=sync.revision, groups=sync.groups, summaries=sync.rows,
                reviewed={
                    k: [g["pathsGroups"], g.get("baseGroups", {}), bool(g.get("rejected"))]
                    for k, g in sync.doc["glyphs"].items()
                    if "baseGroups" in g or g.get("rejected")
                },
            )

    def read(self):
        data = json.loads(self.dest.read_text())
        if data["batch"] != self.meta["batch"]:
            raise ValueError("审核文件批次不匹配")
        for key, row in data["strokes"].items():
            item = self.meta["items"].get(key)
            if item and (
                row["fingerprint"] != item["fingerprint"]
                or len(row["features"]) != 5
                or any(
                    value not in allowed
                    for value, allowed in zip(row["features"], item["options"])
                )
            ):
                raise ValueError(f"{key} 轮廓或分类已变化，请检查审核文件")
        for k, digest in data["rejected"].items():
            if k in self.meta["glyphs"] and digest != self.meta["glyphs"][k]:
                raise ValueError(f"{k} 切分已变化，请检查审核文件")
        return data

    def write(self, data):
        write_json(self.dest, data)

    def update(self, change):
        with self.lock:
            return self._update(change)

    def atlas_review(self, key, change=None):
        with self.lock:
            atlas = (self.sync.out if self.sync else ROOT / ATLAS) / "atlas.js"
            stamp = atlas.stat().st_mtime_ns
            if self.sync and self.sync.stamp != stamp:
                self.connect_atlas(self.sync.out)
            if getattr(self, "atlas_stamp", None) != stamp:
                if self.sync:
                    doc = self.sync.doc
                else:
                    doc = json.loads(atlas.read_text().split("=", 1)[1][:-1])
                forms = {}
                active = {
                    group for g in doc["glyphs"].values()
                    if g["src"] in ("reviewed", "confirmed", "quad")
                    for group in g["pathsGroups"]
                }
                for group in active:
                    name, _, _, vec = doc["groups"][group]
                    forms.setdefault(name, set()).add(vec[0])
                self.atlas = doc
                forms.setdefault("平点", set()).add("类似横")
                self.forms = forms
                self.atlas_stamp = stamp
            k, slot = key.split("-")
            i = int(slot) - 1
            g = self.atlas["glyphs"][k]
            if (g["src"] not in ("reviewed", "confirmed", "quad")
                    or not 0 <= i < len(g["paths"]) or key != f"{k}-{i + 1}"):
                raise ValueError("无效的生产笔画")
            original = g.get("baseGroups", {}).get(str(i), g["pathsGroups"][i])
            name, _, _, vec = self.atlas["groups"][original]
            paths = [self.atlas["paths"][j] for j in g["paths"]]
            fp = sha256(json.dumps(paths).encode()).hexdigest()
            version = sha256((self.version + fp + json.dumps(vec)).encode()).hexdigest()
            inferred = g.get("inferred", {}).get(str(i), vec)
            item = dict(
                char=k, stroke=i + 1, name=name, fingerprint=fp, confirmed=vec,
                options=[
                    sorted(self.forms[name] | {inferred[0]}),
                    ["无", "直", "弧"] if name.startswith("竖") or name == "撇" else ["无", "有"],
                    *[["无", "有"] for _ in range(3)],
                ],
            )
            # A shared row must remain valid in the original differences report.
            if key in self.meta["items"]:
                item["options"] = self.meta["items"][key]["options"]
            data = self.read()
            if (self.meta["glyphs"].get(k, fp) != fp
                    or data["rejected"].get(k, fp) != fp
                    or any(row["fingerprint"] != fp for row in data["strokes"].values()
                           if row["char"] == k)):
                raise ValueError("原字轮廓已变化，请先核对审核记录")
            if change is not None:
                if change.get("version") != version:
                    raise ValueError("图谱已更新，请刷新")
                data = self._apply(data, change, item, paths)
            return dict(
                version=version, batch=data["batch"], key=key,
                confirmed=vec, inferred=inferred, options=item["options"],
                features=data["strokes"].get(key, {}).get("features", vec),
                rejected=k in data["rejected"],
            )

    def _update(self, change):
        if not isinstance(change, dict) or change.get("version") != self.version:
            raise ValueError("页面版本已变化，请刷新")
        key = change["key"]
        item = self.meta["items"][key]
        return self._apply(self.read(), change, item)

    def _apply(self, data, change, item, paths=None):
        key = change["key"]
        k = item["char"]
        if "rejected" in change:
            if type(change["rejected"]) is not bool:
                raise ValueError("无效勾选")
            if change["rejected"]:
                version = item["fingerprint"]
                data["rejected"][k] = version
                if paths is None and (ROOT / ATLAS / "atlas.js").exists():
                    atlas = json.loads((ROOT / ATLAS / "atlas.js").read_text().split("=", 1)[1][:-1])
                    if k in atlas["glyphs"]:
                        paths = [atlas["paths"][i] for i in atlas["glyphs"][k]["paths"]]
                if paths and sha256(json.dumps(paths).encode()).hexdigest() == version:
                    from engine.rejected_layout import decision
                    data.setdefault("layouts", {})[k] = dict(
                        version=version, decision=decision(paths, []))
            else:
                data["rejected"].pop(k, None)
                data.get("layouts", {}).pop(k, None)
        else:
            i = change["axis"]
            if (
                type(i) is not int
                or not 0 <= i < 5
                or change["value"] not in item["options"][i]
            ):
                raise ValueError("无效维度或分类")
            row = data["strokes"].setdefault(
                key,
                dict(
                    char=k,
                    stroke=item["stroke"],
                    name=item["name"],
                    fingerprint=item["fingerprint"],
                    features=item["confirmed"].copy(),
                ),
            )
            row["features"][i] = change["value"]
        self.write(data)
        if self.sync:
            self.sync.publish(data)
            self.review_stamp = self.dest.stat().st_mtime_ns
        return data


def serve(batch, port):
    page = ROOT / "build" / batch / "dimensions.html"
    if page.parent.resolve().parent != ROOT / "build":
        raise ValueError("无效批次")
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.strokes = StrokeReviews(ROOT / RECUT, ROOT / "data/rejected/stroke-reviews.json")
    server.review = Review(page, ROOT / "data/dimension-reviews" / f"{batch}.json")
    if batch == "dim3":
        server.review.connect_atlas(ROOT / ATLAS)
    server.route = f"/build/{batch}/dimensions.html"
    print(f"http://localhost:{port}{server.route}", flush=True)
    server.serve_forever()


class Handler(BaseHTTPRequestHandler):
    def send_body(self, body, kind, status=200):
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(body)

    def reply(self, obj, status=200):
        self.send_body(
            json.dumps(obj, ensure_ascii=False).encode(), "application/json", status
        )

    def allowed(self):
        return self.headers.get("Host") in {
            f"{h}:{self.server.server_port}" for h in ("127.0.0.1", "localhost")
        }

    def do_GET(self):
        if not self.allowed():
            return self.send_error(403)
        path = urlsplit(self.path).path
        review = self.server.review
        if path in ("/", self.server.route):
            return self.send_body(review.page, "text/html")
        if path == "/api/atlas-state":
            try:
                revision = parse_qs(urlsplit(self.path).query).get("revision", [""])[0]
                return self.reply(review.state(revision))
            except (ValueError, KeyError, OSError, TypeError) as e:
                return self.reply(dict(error=str(e)), 409)
        if path == "/api/atlas-review":
            try:
                key = parse_qs(urlsplit(self.path).query)["key"][0]
                return self.reply(review.atlas_review(key))
            except (ValueError, KeyError, OSError, TypeError, IndexError) as e:
                return self.reply(dict(error=str(e)), 409)
        if path == "/api/review":
            try:
                return self.reply(dict(version=review.version, data=review.read()))
            except (ValueError, KeyError, OSError, TypeError) as e:
                return self.reply(dict(error=str(e)), 409)
        if path == "/api/recut-review":
            try:
                return self.reply(self.server.strokes.sync())
            except (ValueError, OSError) as e:
                return self.reply(dict(error=str(e)), 409)
        report = RECUT
        if path == "/" + report and (ROOT / report).is_file():
            return self.send_body((ROOT / report).read_bytes(), "text/html")
        for file in ("index.html", "atlas.js", "summaries.js"):
            if path == "/" + ATLAS + file:
                return self.send_body(
                    (ROOT / ATLAS / file).read_bytes(),
                    "text/html" if file.endswith("html") else "text/javascript",
                )
        return self.send_error(404)

    def do_POST(self):
        if (
            not self.allowed()
            or self.path not in ("/api/review", "/api/atlas-review", "/api/recut-review")
            or self.headers.get("Origin") != "http://" + self.headers["Host"]
            or self.headers.get_content_type() != "application/json"
        ):
            return self.send_error(403)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 2048:
                raise ValueError("无效请求")
            change = json.loads(self.rfile.read(size))
            if self.path == "/api/recut-review":
                return self.reply(self.server.strokes.sync(change))
            if self.path == "/api/atlas-review":
                if not isinstance(change, dict) or not isinstance(change.get("key"), str):
                    raise ValueError("无效笔画")
                return self.reply(self.server.review.atlas_review(change["key"], change))
            data = self.server.review.update(change)
            self.reply(dict(data=data))
        except (ValueError, KeyError, TypeError, OSError) as e:
            self.reply(dict(error=str(e)), 400)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("batch", nargs="?", default="dim3")
    parser.add_argument("--port", type=int, default=4412)
    args = parser.parse_args()
    serve(args.batch, args.port)
