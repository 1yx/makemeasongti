import type { AstroIntegration } from 'astro';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isGlyph, PAGE_SIZE, sourcePage, type Catalogue, type Glyph } from './glyph';

const volume = resolve(process.env.SONGTI_VOLUME || '../../volume');
const source = dirname(volume);
const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
if (manifest.name !== 'makemeasongti' || !manifest.version) {
  throw new Error('The player needs the package.json that accompanies the Songti volume.');
}
export const version: string = manifest.version;

export function catalogue(): Catalogue {
  const file = join(volume, 'catalogue.json');
  if (!existsSync(file) || !existsSync(join(volume, 'glyphs'))) {
    throw new Error(`No Songti data at ${volume}. Set SONGTI_VOLUME to the main branch's volume directory.`);
  }
  const rows = JSON.parse(readFileSync(file, 'utf8')) as Catalogue;
  if (!Object.keys(rows).length) throw new Error('The character catalogue is empty.');
  return rows;
}

export function glyph(char: string): Glyph {
  const record = JSON.parse(readFileSync(join(volume, 'glyphs', filename(char)), 'utf8'));
  if (!record?.strokes?.length || !isGlyph(record, char, record.strokes.length)) {
    throw new Error(`Expected one SVG centerline per stroke for ${char} in makemeasongti@${version}.`);
  }
  return record;
}

function filename(char: string) {
  return char.codePointAt(0)!.toString(16) + '.json';
}

function sourcePages(rows: Catalogue) {
  const pages = new Map<string, string>();
  const entries = Object.entries(rows);
  for (let i = 0; i < entries.length; i += PAGE_SIZE) {
    pages.set(sourcePage(i), JSON.stringify(Object.fromEntries(entries.slice(i, i + PAGE_SIZE))));
  }
  return pages;
}

function publishJSON(file: string, output: string) {
  const dest = join(output, file);
  copyFileSync(join(volume, file), dest);
  // A local catalogue can be owner-only. Change only the static copy.
  chmodSync(dest, 0o644);
}

function copyLicenses(dir: string) {
  copyFileSync('LICENSE', join(dir, 'LICENSE'));
  const license = join(source, 'LICENSE.md');
  const english = join(source, 'LICENSE-en.md');
  const licenses = join(source, 'licenses');
  if (!existsSync(license) || !existsSync(licenses)) return;
  const dest = join(dir, 'data-license');
  mkdirSync(dest, { recursive: true });
  copyFileSync(license, join(dest, 'LICENSE.md'));
  cpSync(licenses, join(dest, 'licenses'), { recursive: true });
  if (existsSync(english)) copyFileSync(english, join(dest, 'LICENSE-en.md'));
  const readme = join(source, 'README.md');
  if (existsSync(readme)) {
    const section = readFileSync(readme, 'utf8')
      .split(/(?=^## )/m)
      .find(text => /^## (?:推荐|使用与)?署名\r?\n/.test(text));
    if (!section) throw new Error('Missing attribution section in the volume README.');
    writeFileSync(join(dest, 'README.md'), section);
  }
}

// The public demo inlines its examples. Only the explorer test fixture
// needs a route, a catalogue and a directory of individual characters.
export function volumeAssets(testViewer = false): AstroIntegration {
  return {
    name: 'songti-volume',
    hooks: {
      'astro:config:setup': ({ injectRoute }) => {
        if (testViewer) injectRoute({ pattern: '/viewer-fixture', entrypoint: './tests/fixture.astro' });
      },
      'astro:server:setup': ({ server }) => {
        if (!testViewer) return;
        const base = server.config.base;
        const pages = sourcePages(catalogue());
        server.middlewares.use((request, response, next) => {
          const path = request.url?.split('?')[0] ?? '';
          const name = path.startsWith(base) ? path.slice(base.length) : path.slice(1);
          const page = pages.get(name);
          if (page) {
            response.setHeader('Content-Type', 'application/json; charset=utf-8');
            response.end(page);
            return;
          }
          if (!/^(?:catalogue|glyphs\/[a-f0-9]{4,6})\.json$/.test(name)) return next();
          readFile(join(volume, name)).then((data) => {
            response.setHeader('Content-Type', 'application/json; charset=utf-8');
            response.end(data);
          }, () => {
            response.statusCode = 404;
            response.end();
          });
        });
      },
      'astro:build:done': ({ dir, logger }) => {
        const output = fileURLToPath(dir);
        copyLicenses(output);
        if (!testViewer) return;
        const rows = catalogue();
        const chars = Object.keys(rows);
        mkdirSync(join(output, 'sources'), { recursive: true });
        for (const [path, data] of sourcePages(rows)) writeFileSync(join(output, path), data);
        mkdirSync(join(output, 'glyphs'), { recursive: true });
        publishJSON('catalogue.json', output);
        for (const char of chars) publishJSON(join('glyphs', filename(char)), output);
        logger.info(`Copied ${chars.length.toLocaleString('en-US')} glyph files and license notices.`);
      },
    },
  };
}
