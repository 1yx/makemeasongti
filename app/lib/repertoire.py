"""Shared hanzi-chai selection and symbolic stroke expansion. No font geometry."""
import json
import zlib
from functools import lru_cache


class Repertoire:
    def __init__(self, packed):
        rows = json.loads(zlib.decompress(packed))
        self.db = {chr(r['unicode']): r for r in rows}
        if len(rows) != len(self.db):
            raise ValueError('Duplicate codepoints')
        self.fallback_tags = {}
        self.skipped_references = {}
        self.active = set()

    @lru_cache(None)
    def selected(self, ch):
        if ch not in self.db:
            raise ValueError(f'Missing character {ch}')
        glyphs = self.db[ch]['glyphs']
        for i, glyph in enumerate(glyphs):
            if not glyph.get('tags') or 'G' in glyph['tags']:
                return i, glyph
        if not glyphs:
            raise ValueError(f'No glyph for {ch}')
        priority = ['G', 'H', 'T', 'J', 'K', 'N', 'V', 'M', 'S', 'B', 'U']
        index, glyph = min(enumerate(glyphs), key=lambda pair: min((priority.index(t) if t in priority else -1 for t in pair[1].get('tags', [])), default=0))
        self.fallback_tags[ch] = {'glyph_index': index, 'tags': glyph.get('tags', [])}
        return index, glyph

    @lru_cache(None)
    def expand(self, ch):
        if ch in self.active:
            raise ValueError(f'Cyclic reference involving {ch}')
        self.active.add(ch)
        try:
            _, glyph = self.selected(ch)
            kind = glyph['type']
            if kind == 'basic_component':
                strokes = [(s['feature'], ch, i) for i, s in enumerate(glyph['strokes'])]
            elif kind in ('identity', 'derived_component'):
                base = self.expand(glyph['source'])
                if kind == 'identity':
                    strokes = list(base)
                else:
                    strokes = []
                    for i, s in enumerate(glyph['strokes']):
                        if s['feature'] != 'reference':
                            strokes.append((s['feature'], ch, i))
                            continue
                        index = s['index']
                        if not isinstance(index, int) or not 0 <= index < len(base):
                            # Upstream deliberately skips out-of-range references; retain evidence.
                            self.skipped_references.setdefault(ch, []).append({'stroke_index': i, 'source': glyph['source'], 'source_index': index, 'source_count': len(base)})
                            continue
                        strokes.append(base[index])
            elif kind in ('compound', 'spliced_component'):
                parts = [list(self.expand(p)) for p in glyph['operandList']]
                strokes = self.order(parts, glyph.get('order'), ch)
            else:
                raise ValueError(f'Unknown glyph type {kind}')
            if not strokes:
                raise ValueError(f'Empty stroke sequence for {ch}')
            return tuple(strokes)
        finally:
            self.active.remove(ch)

    @staticmethod
    def order(parts, order, ch):
        if order is None:
            return [s for part in parts for s in part]
        parts = [list(p) for p in parts]
        strokes = []
        for item in order:
            index, count = item['index'], item['strokes']
            if not isinstance(index, int) or not 0 <= index < len(parts):
                raise ValueError(f'Invalid order index in {ch}')
            if not isinstance(count, int) or not 0 <= count <= len(parts[index]):
                raise ValueError(f'Invalid order stroke count in {ch}')
            take = len(parts[index]) if count == 0 else count
            strokes.extend(parts[index][:take])
            parts[index] = parts[index][take:]
        if any(parts):
            raise ValueError(f'Order omits strokes in {ch}')
        return strokes

    def dependencies(self, ch):
        _, glyph = self.selected(ch)
        if glyph['type'] in ('identity', 'derived_component'):
            return [glyph['source']]
        return glyph.get('operandList', [])

    def closure(self, ch, seen=None):
        seen = set() if seen is None else seen
        if ch not in seen:
            seen.add(ch)
            for child in self.dependencies(ch):
                self.closure(child, seen)
        return seen
