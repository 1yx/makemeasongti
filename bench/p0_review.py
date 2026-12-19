"""Serve the report and its local human decisions: python -m bench.p0_review."""
import argparse
import json
from datetime import datetime, timezone
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit, parse_qs

from bench.dimension_review import ROOT, write_json

API = "/api/p0-reviews"


class Reviews:
    def __init__(self, report, dest):
        self.report, self.dest = report, dest
        self.lock = Lock()
        dest.parent.mkdir(parents=True, exist_ok=True)
        if not dest.exists():
            write_json(dest, {"schema": 2, "reviews": {}, "history": []})
        elif "schema" not in self.read():
            self.migrate()

    def migrate(self):
        old = self.read()
        backup = self.dest.with_suffix(".whole.json")
        if not backup.exists():
            write_json(backup, old)
        state = {"schema": 2, "reviews": {}, "history": []}
        events = old["history"] + list(old["reviews"].values())
        for event in sorted(events, key=lambda r: r["reviewedAt"]):
            k, n = event["k"], event["viewedStroke"]
            if not n:
                continue
            item = dict(event, stroke=n, blocked={str(n): event["blocked"][str(n)]}
                        if str(n) in event["blocked"] else {})
            key = f"{k}-{n}"
            if key in state["reviews"]:
                state["history"].append(state["reviews"][key])
            state["reviews"][key] = item
        write_json(self.dest, state)

    def case(self, k):
        if not isinstance(k, str) or len(k) != 1 or not k.isalpha():
            raise ValueError("无效字")
        row = json.loads((self.report / "cases" / f"{k}.json").read_text())
        data = row["component"]
        if row["k"] != k or data["status"] != "待复核":
            raise ValueError("待复核列表已变动，请刷新")
        body = json.dumps(data, ensure_ascii=False, sort_keys=True).encode()
        return data, sha256(body).hexdigest()

    def read(self):
        return json.loads(self.dest.read_text())

    def current(self):
        states = {}
        versions = {}
        for key, item in self.read()["reviews"].items():
            k = item["k"]
            try:
                if k not in versions:
                    versions[k] = self.case(k)[1]
            except (FileNotFoundError, ValueError):
                continue
            if item["version"] == versions[k]:
                states[key] = item["approved"]
        return states

    def save(self, change):
        with self.lock:
            k, approved, n = change["k"], change["approved"], change["stroke"]
            data, version = self.case(k)
            if version != change["version"]:
                raise ValueError("切分结果已更新，请刷新后再审")
            if type(approved) is not bool or type(n) is not int or not 1 <= n <= len(data["checks"]):
                raise ValueError("无效审核内容")
            key = f"{k}-{n}"
            check = data["checks"][n-1]
            reasons = {str(n): check} if check["reason"] else {}
            state = self.read()
            previous = state["reviews"].get(key)
            if previous:
                state["history"].append(previous)
            state["reviews"][key] = dict(
                stroke=n, check=check,
                k=k, approved=approved, version=version, viewedStroke=n,
                reviewedAt=datetime.now(timezone.utc).isoformat(),
                retrieval=data.get("retrieval"), direct=data.get("direct"), blocked=reasons,
            )
            write_json(self.dest, state)
            return {"k": k, "stroke": n, "approved": approved}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, request, address, server):
        super().__init__(request, address, server, directory=str(server.reviews.report))

    def reply(self, data, code=200):
        payload = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def allowed(self):
        return self.headers.get("Host") in {f"{h}:{self.server.server_port}" for h in ("localhost", "127.0.0.1")}

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path != API:
            return super().do_GET()
        if not self.allowed():
            return self.reply({}, 403)
        try:
            query = parse_qs(url.query)
            if "k" in query:
                data, version = self.server.reviews.case(query["k"][0])
                return self.reply(dict(component=data, version=version))
            self.reply(self.server.reviews.current())
        except (OSError, ValueError, KeyError):
            self.reply({"error": "无法读取本地复核记录或字形"}, 409)

    def do_POST(self):
        if (self.path != API or not self.allowed()
                or self.headers.get("Origin") != "http://" + self.headers["Host"]
                or self.headers.get_content_type() != "application/json"):
            return self.reply({}, 403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 2048:
                raise ValueError("无效请求长度")
            change = json.loads(self.rfile.read(size))
            self.reply(self.server.reviews.save(change))
        except ValueError as e:
            self.reply({"error": str(e)}, 409)
        except (OSError, KeyError, TypeError):
            self.reply({"error": "本地文件保存失败"}, 500)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=4413)
    parser.add_argument("--dest", type=Path, default=ROOT / "data/p0-reviews/decisions.json")
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.reviews = Reviews(ROOT / "build/order_validation", args.dest)
    server.serve_forever()
