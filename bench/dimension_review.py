"""Loopback-only editor for one generated dimensions report."""

import argparse
import json
import os
import tempfile
from threading import Lock
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
ATLAS = "data/candidates/stroke_atlas/"
MARKER = '<script id="dataset" type="application/json">'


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
        self.read()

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
        with tempfile.NamedTemporaryFile(dir=self.dest.parent, delete=False) as f:
            tmp = Path(f.name)
            try:
                f.write(
                    (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()
                )
                f.flush()
                os.fsync(f.fileno())
                f.close()
                os.replace(tmp, self.dest)
            finally:
                tmp.unlink(missing_ok=True)

    def update(self, change):
        with self.lock:
            return self._update(change)

    def _update(self, change):
        if not isinstance(change, dict) or change.get("version") != self.version:
            raise ValueError("页面版本已变化，请刷新")
        key = change["key"]
        item = self.meta["items"][key]
        data = self.read()
        k = item["char"]
        if "rejected" in change:
            if type(change["rejected"]) is not bool:
                raise ValueError("无效勾选")
            if change["rejected"]:
                data["rejected"][k] = self.meta["glyphs"][k]
            else:
                data["rejected"].pop(k, None)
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
        return data


def serve(batch, port):
    page = ROOT / "build" / batch / "dimensions.html"
    if page.parent.resolve().parent != ROOT / "build":
        raise ValueError("无效批次")
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.review = Review(page, ROOT / "data/dimension-reviews" / f"{batch}.json")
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
        if path == "/api/review":
            try:
                return self.reply(dict(version=review.version, data=review.read()))
            except (ValueError, KeyError, OSError, TypeError) as e:
                return self.reply(dict(error=str(e)), 409)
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
            or self.path != "/api/review"
            or self.headers.get("Origin") != "http://" + self.headers["Host"]
            or self.headers.get_content_type() != "application/json"
        ):
            return self.send_error(403)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 2048:
                raise ValueError("无效请求")
            data = self.server.review.update(json.loads(self.rfile.read(size)))
            self.reply(dict(data=data))
        except (ValueError, KeyError, TypeError, OSError) as e:
            self.reply(dict(error=str(e)), 400)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("batch", nargs="?", default="dim3")
    parser.add_argument("--port", type=int, default=4412)
    args = parser.parse_args()
    serve(args.batch, args.port)
