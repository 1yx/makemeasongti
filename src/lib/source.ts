import { hex, isGlyph, sourcePage, type Catalogue, type Entry, type Glyph } from './glyph';
import { readJSON } from './request';

const registries = ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/'];

/** Resolve standalone assets locally or pin both CDNs to the same npm release. */
function dataRoot(version: string, registry: string) {
  return version ? `${registry}makemeasongti@${version}/volume/` : import.meta.env.BASE_URL;
}

/** Link directly to the JSON file on the provider that served the drawing. */
export function glyphURL(char: string, version = '', registry = registries[0]) {
  return `${dataRoot(version, registry)}glyphs/${hex(char)}.json`;
}

/** Drawing, catalogue metadata and the matching public URL. */
export type Result = { glyph: Glyph; entry: Entry; url: string };

/** Check external metadata before using it as a stroke count. */
function validEntry(entry: Entry | undefined): entry is Entry {
  return typeof entry?.seq === 'string' && typeof entry.reference === 'string'
    && typeof entry.trajectory === 'string';
}

// Standalone builds serve local files. An embedding site can opt into an
// exact npm release. Never mix revisions or fall back on a cancelled search.
/** Cache successfully validated catalogue metadata for this viewer only. */
export function createSource(version = '') {
  if (version && !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('The data source needs an exact version.');
  }
  const providers = version ? registries : [''];
  let catalogue: Catalogue | undefined;

  return async function lookup(char: string, index: number, signal: AbortSignal): Promise<Result> {
    for (const provider of providers) {
      const attempt = new AbortController();
      const cancel = () => attempt.abort();
      signal.throwIfAborted();
      signal.addEventListener('abort', cancel, { once: true });
      const url = glyphURL(char, version, provider);
      const path = version ? 'catalogue.json' : sourcePage(index);
      try {
        const [glyph, rows] = await Promise.all([
          readJSON<Glyph>(url, attempt),
          catalogue ?? readJSON<Catalogue>(dataRoot(version, provider) + path, attempt),
        ]);
        const entry = rows[char];
        if (!validEntry(entry) || !isGlyph(glyph, char, entry.seq.length)) {
          throw new Error('Mismatched stroke data');
        }
        if (version) { catalogue = rows; }
        return { glyph, entry, url };
      } catch (error) {
        attempt.abort();
        if (signal.aborted || provider === providers[providers.length - 1]) { throw error; }
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    }
    throw new Error('No data source available.');
  };
}
