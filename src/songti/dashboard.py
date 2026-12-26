"""Read-only localhost monitor. Serve counters and published glyphs only."""

from __future__ import annotations

import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import time
from urllib.parse import urlsplit

from songti.files import encode, read, verified

ASSET = re.compile(r"/book/(catalogue\.json|glyphs/[0-9a-f]{1,6}\.json)")


def load(path: Path) -> dict:
    try:
        return read(path)
    except FileNotFoundError:
        return {}


def progress_file(folder: Path) -> Path:
    """An atomic build is visible only under its staging name until rename."""
    file = folder / "progress.json"
    if folder.exists() or not folder.parent.is_dir():
        return file
    prefix = f".{folder.name}-"
    for sibling in folder.parent.iterdir():
        if sibling.name.startswith(prefix) and not sibling.is_symlink():
            temporary = sibling / "progress.json"
            if temporary.is_file():
                return temporary
    return file


def working(folder: Path) -> tuple[list[dict], int | None]:
    """Ignore a stale snapshot after interruption. Only report assigned work."""
    path = folder / "active.json"
    try:
        age = max(0, round(time() - path.stat().st_mtime))
        if age <= 15:
            return read(path)["active"], age
    except FileNotFoundError:
        pass
    return [], None


def stage(folder: Path, task: str, total: int) -> dict:
    """Keep completed cases distinct from valid input to the next stage."""
    path = progress_file(folder)
    try:
        age = max(0, round(time() - path.stat().st_mtime))
        updated = path.stat().st_mtime_ns
        status = read(path)
    except FileNotFoundError:
        # An atomic rename can land between polling and reading.
        status, age, updated = {}, None, 0
    report = folder / "summary.json"
    summary = load(report)
    if summary and report.stat().st_mtime_ns < updated:
        # During a retry, the previous run's summary is still on disk.
        summary = {}
    current = status.get("task")
    active = task == current
    done = status["done"] if active else 0
    if active:
        total = status["total"]
    waiting = status.get("flagged", 0) if active else 0
    missing = status.get("missing", 0) if active else 0
    finalized = active and bool(summary) and done == total
    if task == "browser" and current == "inspect":
        # Invalid files never reach Chromium. Only report real measurements.
        done = total = status["total"]
        finalized = True
    elif task == "browser" and summary and not summary.get("runtime"):
        done = total = 0
        finalized = True
    elif task == "inspect" and summary:
        done = total = summary["total"]
        waiting = summary["flagged"]
        finalized = True
    elif task in ("infer", "revise") and finalized:
        missing = len(summary["missing"])
    assigned = []
    if active and not finalized and task == "infer":
        assigned, heartbeat = working(folder)
        if assigned:
            age = heartbeat
    return dict(
        assigned=assigned,
        task=task,
        total=total,
        done=done,
        missing=missing,
        flagged=waiting,
        last=status.get("last", "") if active else "",
        age=age if active else None,
        finalized=finalized,
    )


def site_folder(config: Path, spec: dict) -> Path | None:
    """Only link a website export made from the currently published volume."""
    if not spec.get("site"):
        return None
    site = (config.parent / spec["site"]).resolve()
    volume = (config.parent / spec["volume"]).resolve()
    if not (volume / "checksums.json").is_file():
        return None
    try:
        for name in ("summary.json", "checksums.json", "site-manifest.json"):
            file = site / name
            if not file.is_file() or file.is_symlink():
                return None
        summary = verified(site / "summary.json", read(site / "checksums.json")["summary.json"])
        source = json.loads(summary)["sources"]["graphics"]
        if source and source == read(volume / "summary.json")["graphics"]:
            return site
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return None


def site_asset(config: Path, path: str) -> tuple[str, bytes]:
    folder = site_folder(config, read(config))
    if folder is not None:
        if path in {"/radicals/", "/radicals/index.html"}:
            return "text/html", Path(__file__).with_name("radicals.html").read_bytes()
        if path == "/radicals/site-manifest.json":
            try:
                expected = read(folder / "checksums.json")["site-manifest.json"]
                return "application/json", verified(folder / "site-manifest.json", expected)
            except (OSError, ValueError, KeyError, TypeError) as exc:
                raise FileNotFoundError(path) from exc
    raise FileNotFoundError(path)


def status(config: Path) -> dict:
    spec = read(config)
    base = config.parent
    flows = []
    for flow in spec["flows"]:
        cards = [
            dict(stage(base / folder, task, flow["total"]), title=title)
            for task, title, folder in flow["steps"]
        ]
        flows.append(dict(title=flow["title"], note=flow["note"], steps=cards))
    book = base / spec["volume"]
    return dict(
        title=spec["title"],
        flows=flows,
        radicals=site_folder(config, spec) is not None,
        published=(book / "checksums.json").is_file(),
    )


def asset(config: Path, path: str) -> tuple[str, bytes]:
    if path == "/":
        return "text/html", Path(__file__).with_name("monitor.html").read_bytes()
    if path == "/status.json":
        return "application/json", encode(status(config))
    if path.startswith("/radicals/"):
        return site_asset(config, path)
    match = ASSET.fullmatch(path)
    if path not in {"/book/", "/book/index.html"} and not match:
        raise FileNotFoundError(path)
    book = (config.parent / read(config)["volume"]).resolve()
    file = (book / (match[1] if match else "index.html")).resolve()
    if not file.is_relative_to(book) or not (book / "checksums.json").is_file():
        raise FileNotFoundError(path)
    return ("application/json" if match else "text/html"), file.read_bytes()


def serve(config: Path, port: int) -> None:
    status(config)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            try:
                kind, data = asset(config, urlsplit(self.path).path)
            except FileNotFoundError:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
