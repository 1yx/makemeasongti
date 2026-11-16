#!/usr/bin/env python3
"""Local annotation tool. Run: python3.9 app/server.py --host 0.0.0.0"""
import argparse
import csv
import json
import math
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data/manual'
with (ROOT / 'vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv').open(encoding='utf-8-sig') as f:
    ROWS = list(csv.DictReader(f, delimiter='\t'))
BY_CHAR = {r['汉字']: r for r in ROWS}
FONT = TTFont(ROOT / 'vendor/wenjin/ttf/WenJinMinchoP0-Regular.ttf')
GLYPHS, CMAP = FONT.getGlyphSet(), FONT.getBestCmap()
LOCK = threading.Lock()
STATIC = {'/': 'app-old/index.html', '/app.js': 'app-old/app.js',
          '/scripts/technical-validation/geometry.js': 'scripts/technical-validation/geometry.js',
          '/scripts/alignment-validation/alignment.js': 'scripts/alignment-validation/alignment.js',
          '/scripts/stroke-cap-validation/caps.js': 'scripts/stroke-cap-validation/caps.js'}


def validate(data):
    if not isinstance(data, dict) or data.get('char') not in BY_CHAR:
        raise ValueError('未知字符')
    medians = data.get('medians')
    if not isinstance(medians, list) or len(medians) > 100:
        raise ValueError('轨迹格式错误')
    for stroke in medians:
        if not isinstance(stroke, list) or not 2 <= len(stroke) <= 20000:
            raise ValueError('每笔至少两个点')
        for point in stroke:
            if not isinstance(point, list) or len(point) != 2 or any(type(x) not in (int, float) or not math.isfinite(x) or not -2048 <= x <= 2048 for x in point):
                raise ValueError('坐标错误')
    strokes = data.get('strokes', [])
    if not isinstance(strokes, list) or len(strokes) > 100 or any(not isinstance(p, str) or len(p) > 2000000 for p in strokes):
        raise ValueError('轮廓格式错误')
    if data.get('status') not in ('draft', 'reviewed'):
        raise ValueError('状态错误')
    if data['status'] == 'reviewed':
        count = int(BY_CHAR[data['char']]['笔画数'])
        metrics = data.get('metrics', {})
        if len(medians) != count or len(strokes) != count or any(not p.strip() for p in strokes) or data.get('human_confirmed') is not True:
            raise ValueError('尚未完成笔数核对与人工确认')
        if metrics.get('empty_strokes') != [] or metrics.get('missing_px') != 0 or metrics.get('overflow_px') != 0:
            raise ValueError('几何检查未通过')
    return data


def load(char):
    p = DATA / f'{char}.json'
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None


def save(data):
    validate(data)
    DATA.mkdir(parents=True, exist_ok=True)
    path = DATA / f"{data['char']}.json"
    with LOCK:
        temp = path.with_suffix('.tmp')
        with temp.open('w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        temp.replace(path)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlsplit(self.path)
        try:
            if url.path == '/api/queue':
                result = []
                for row in ROWS:
                    char = row['汉字']
                    record = load(char)
                    result.append({'char': char, 'tier': row['级别'], 'count': int(row['笔画数']),
                                   'missing': not (ROOT / 'vendor/makemeahanzi-medians' / f'{char}.json').exists(),
                                   'status': record['status'] if record else 'new'})
                self.json(result)
            elif url.path == '/api/glyph':
                char = parse_qs(url.query).get('char', [''])[0]
                if char not in BY_CHAR:
                    raise ValueError('未知字符')
                row = BY_CHAR[char]
                with LOCK:
                    pen = SVGPathPen(GLYPHS)
                    scale = 1024 / FONT['head'].unitsPerEm
                    GLYPHS[CMAP[ord(char)]].draw(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
                p = ROOT / 'vendor/makemeahanzi-medians' / f'{char}.json'
                self.json({'char': char, 'count': int(row['笔画数']), 'sequence': row['笔顺码（1横2竖3撇4点/捺5折）'],
                           'outline': pen.getCommands(), 'medians': json.loads(p.read_text())['medians'] if p.exists() else [], 'record': load(char)})
            elif url.path in STATIC:
                self.path = '/' + STATIC[url.path]
                super().do_GET()
            else:
                self.send_error(404)
        except (ValueError, KeyError) as error:
            self.json({'error': str(error)}, 400)

    def do_POST(self):
        if self.path != '/api/glyph' or urlsplit(self.headers.get('Origin', '')).netloc != self.headers.get('Host'):
            self.json({'error': '请求来源无效'}, 403)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 16 * 1024 * 1024:
                raise ValueError('数据过大')
            data = json.loads(self.rfile.read(length))
            save(data)
            self.json({'saved': data['char'], 'status': data['status']})
        except (ValueError, TypeError, KeyError) as error:
            self.json({'error': str(error)}, 400)
        except OSError:
            self.json({'error': '写入失败，请保留页面并重试保存'}, 500)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=4400)
    args = parser.parse_args()
    print(f'Open http://{args.host}:{args.port}', flush=True)
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()
