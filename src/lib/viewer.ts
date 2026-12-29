import { elements } from './dom';
import { format, hex, isGlyph, parseQuery, sourceLinks, type Glyph, type Entry } from './glyph';
import { createPlayer } from './player';
import { createSource, glyphURL, type Result } from './source';

/** Keep normal page anchors independent from shared character URLs. */
function isPageAnchor() {
  return location.hash === '#main' || location.hash === '#songti-viewer'
    || location.hash.startsWith('#source-');
}

/** Rebuild a metadata cell with one independent link per reference. */
function setSources(container: HTMLElement, source: string, suffix: string) {
  container.title = source;
  container.replaceChildren();
  sourceLinks(source).forEach(({ label, href, title }, index) => {
    if (index) { container.append(' + '); }
    if (!href) { container.append(label); return; }
    const link = document.createElement('a');
    link.href = `${href}${suffix}`;
    link.title = title;
    link.textContent = label;
    container.append(link);
  });
}

/** Keep the explanatory sections in the same order as the active source links. */
function bindNotes(sample: string) {
  const guide = document.querySelector<HTMLElement>('[data-source-guide]');
  const sections = Array.from(guide?.querySelectorAll<HTMLElement>('[data-source]') ?? []);
  return (char: string, entry: Entry) => {
    // Including the code point in a non-default anchor makes a copied link reloadable.
    const suffix = char === sample ? '' : `-${hex(char)}`;
    if (!guide) { return ''; }
    const paths = sourceLinks(entry.trajectory);
    const links = [...sourceLinks(entry.reference), ...paths];
    const multiple = guide.querySelector<HTMLElement>('[data-multiple]');
    if (multiple) { multiple.hidden = paths.length < 2; }
    const variant = guide.querySelector('[data-animcjk]');
    if (variant) {
      variant.textContent = paths.filter(link => link.href === '#source-animcjk').map(link => link.label).join(' + ');
    }
    const back = guide.querySelector('a[href="#songti-viewer"]');
    for (const section of sections) { section.hidden = true; }
    for (const { href } of links) {
      const section = sections.find(item => `#${item.dataset.source}` === href);
      if (!section) { continue; }
      const heading = section.querySelector('h2');
      if (heading) { heading.id = `${href.slice(1)}${suffix}`; }
      section.hidden = false;
      guide.insertBefore(section, back);
    }
    return suffix;
  };
}

/** Decode only character fragments, including non-BMP code points. */
function fragment() {
  const point = /^#source-[a-z0-9]+-([0-9a-f]{4,6})$/i.exec(location.hash)?.[1];
  if (point) { return parseQuery(`U+${point}`); }
  if (isPageAnchor()) { return ''; }
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return location.hash.slice(1);
  }
}

/** Use the server-rendered drawing even if both CDNs are offline. */
function readSample(root: HTMLElement) {
  const { sample, entry, characters, version } = root.dataset;
  if (!sample || !entry || !characters) { throw new Error('Missing initial character'); }
  const glyph = JSON.parse(sample) as Glyph;
  const row = JSON.parse(entry) as Entry;
  return {
    keys: Array.from(characters),
    initial: { glyph, entry: row, url: glyphURL(glyph.char, version) },
  };
}

/** Explicit selection is independent of the playback clock. */
type Selection = { glyph: Glyph; index: number | null };
const current = new WeakMap<HTMLElement, Selection>();

/** Late subscribers get the last validated glyph without another network request. */
export function onGlyph(root: HTMLElement, display: (glyph: Glyph, index: number | null) => void) {
  /** Read the most recent successful selection, including the initial sample. */
  function update() {
    const data = current.get(root);
    if (data) { display(data.glyph, data.index); }
  }
  root.addEventListener('songti:glyph', update);
  update();
}

/** Drive the same selection from an external data panel. Indices are zero-based. */
export function selectStroke(root: HTMLElement, index: number | null) {
  root.dispatchEvent(new CustomEvent('songti:select', { detail: index }));
}

/** Bind each validated drawing to the stage, metadata and JSON download. */
function displayDetails(root: HTMLElement, keys: string[]) {
  const el = elements(root);
  const draw = createPlayer(root, (glyph, index) => {
    current.set(root, { glyph, index });
    root.dispatchEvent(new Event('songti:glyph'));
  });
  const notes = bindNotes(el('character').textContent?.trim() ?? '');
  let download = '';
  return (index: number, { glyph, entry, url }: Result) => {
    const char = keys[index];
    if (!isGlyph(glyph, char, entry.seq.length)) { throw new Error('Invalid drawing'); }
    draw(glyph);
    el('character').textContent = char;
    el('code').textContent = `U+${hex(char).toUpperCase()}`;
    el<HTMLAnchorElement>('code').href = url;
    el('position').textContent = `${format(index + 1)} / ${format(keys.length)}`;
    el('sequence').textContent = entry.seq;
    const suffix = notes(char, entry);
    setSources(el('reference'), entry.reference, suffix);
    setSources(el('trajectory'), entry.trajectory, suffix);
    el<HTMLButtonElement>('prev').disabled = index === 0;
    el<HTMLButtonElement>('next').disabled = index === keys.length - 1;
    for (const link of root.querySelectorAll<HTMLAnchorElement>('[data-example]')) {
      if (link.dataset.example === char) { link.setAttribute('aria-current', 'true'); }
      else { link.removeAttribute('aria-current'); }
    }
    if (!root.dataset.version) { document.title = `${char} · Make Me a Songti`; }
    const file = root.querySelector<HTMLAnchorElement>('[data-download]');
    if (file) {
      if (download) { URL.revokeObjectURL(download); }
      download = URL.createObjectURL(new Blob([JSON.stringify(glyph)], { type: 'application/json' }));
      file.href = download;
      file.download = `${hex(char)}.json`;
      file.hidden = false;
    }
  };
}

/** Leave modified keyboard shortcuts to the browser. */
function hasModifier(event: KeyboardEvent) {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

/** Browse with arrow keys outside editable controls and site navigation. */
function navigationKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || hasModifier(event)) { return 0; }
  const target = event.target;
  if (target instanceof Element && target.closest('input, select, textarea, pre, [role="tablist"], [contenteditable], header, footer')) { return 0; }
  if (event.key === 'ArrowLeft') { return -1; }
  return event.key === 'ArrowRight' ? 1 : 0;
}

/** Only the latest lookup may change the rendering, URL and retry action. */
class Viewer {
  private readonly el: ReturnType<typeof elements>;
  private readonly input: HTMLInputElement;
  private readonly retry: HTMLButtonElement;
  private readonly display: ReturnType<typeof displayDetails>;
  private readonly lookup: ReturnType<typeof createSource>;
  private readonly keys: string[];
  private readonly initial: Result;
  private position = 0;
  private requested = 0;
  private request?: AbortController;
  private delay = 0;

  /** Resolve controls and validate the initial record before attaching handlers. */
  constructor(private readonly root: HTMLElement) {
    this.el = elements(root);
    this.input = this.el<HTMLInputElement>('query');
    this.retry = this.el<HTMLButtonElement>('retry');
    const { keys, initial } = readSample(root);
    this.keys = keys;
    this.initial = initial;
    this.lookup = createSource(root.dataset.version);
    this.display = displayDetails(root, keys);
  }

  /** Honor text typed before the browser finished downloading the script. */
  start() {
    this.bind();
    this.show(this.keys.indexOf(this.initial.glyph.char), this.initial);
    this.el<HTMLButtonElement>('submit').disabled = false;
    this.root.dispatchEvent(new Event('songti:ready'));
    const typed = this.input.value.trim();
    const target = typed || fragment();
    if (target) { this.search(target, Boolean(typed)); }
  }

  /** Keep form entry, examples, history and keyboard navigation in sync. */
  private bind() {
    this.el('lookup').addEventListener('submit', event => {
      event.preventDefault();
      this.search(this.input.value, true);
    });
    this.input.addEventListener('input', () => {
      if (this.input.hasAttribute('aria-invalid')) {
        this.input.removeAttribute('aria-invalid');
        this.notify('');
      }
    });
    this.el('prev').addEventListener('click', () => this.browse(this.requested - 1));
    this.el('next').addEventListener('click', () => this.browse(this.requested + 1));
    for (const link of this.root.querySelectorAll<HTMLAnchorElement>('[data-example]')) {
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) { return; }
        event.preventDefault();
        this.browse(this.keys.indexOf(link.dataset.example ?? ''));
      });
    }
    window.addEventListener('hashchange', () => {
      const shared = fragment();
      if (isPageAnchor() && !shared) { return; }
      const target = shared || this.initial.glyph.char;
      if (target === this.keys[this.position] && this.position === this.requested) { return; }
      this.input.value = '';
      this.search(target);
    });
    document.addEventListener('keydown', event => {
      const step = navigationKey(event);
      if (!step) { return; }
      event.preventDefault();
      this.browse(this.requested + step);
    });
  }

  /** Keep status and errors in separate live regions. */
  private notify(message: string, error = false) {
    this.el('feedback').hidden = !error;
    this.el('notice').textContent = error ? message : '';
    this.el('loading').textContent = error ? '' : message;
    this.retry.hidden = true;
  }

  /** Cancel the superseded request and its delayed status update together. */
  private stopWaiting() {
    this.request?.abort();
    this.request = undefined;
    window.clearTimeout(this.delay);
    this.el('result').setAttribute('aria-busy', 'false');
  }

  /** Leave the previous character visible and allow retrying the failed lookup. */
  private failure(char: string, index: number) {
    this.stopWaiting();
    this.requested = this.position;
    this.root.dispatchEvent(new Event('songti:error'));
    this.notify(`Could not load ${char}.`, true);
    this.retry.hidden = false;
    this.retry.onclick = () => {
      this.root.dispatchEvent(new Event('songti:retry'));
      void this.open(index);
    };
  }

  /** Commit the browse position only after a successful render. */
  private show(index: number, result: Result) {
    this.display(index, result);
    this.requested = this.position = index;
    this.notify('');
    this.stopWaiting();
  }

  /** Load one entry and ignore callbacks from a superseded request. */
  private async open(index: number) {
    const char = this.keys[index];
    if (!char) { return; }
    this.input.removeAttribute('aria-invalid');
    this.stopWaiting();
    this.requested = index;
    const current = new AbortController();
    this.request = current;
    this.root.dispatchEvent(new Event('songti:request'));
    this.el('result').setAttribute('aria-busy', 'true');
    this.notify(`Loading ${char}…`);
    this.delay = window.setTimeout(() => this.notify('Still loading… Check your connection.'), 5000);
    try {
      const result = char === this.initial.glyph.char ? this.initial : await this.lookup(char, index, current.signal);
      if (current !== this.request) { return; }
      this.show(index, result);
      this.root.dispatchEvent(new Event('songti:result'));
      if (fragment() !== char) {
        history.replaceState(null, '', `#${encodeURIComponent(char)}`);
      } else if (isPageAnchor()) {
        document.getElementById(location.hash.slice(1))?.scrollIntoView();
      }
    } catch {
      if (current === this.request) { this.failure(char, index); }
    }
  }

  /** Reject unknown code points locally before contacting any data provider. */
  private search(value: string, fromField = false) {
    const index = this.keys.indexOf(parseQuery(value));
    if (index >= 0) { void this.open(index); return; }
    this.stopWaiting();
    this.requested = this.position;
    this.notify('No match. Enter one character or a code point such as U+5B8B.', true);
    if (fromField) {
      this.input.setAttribute('aria-invalid', 'true');
      this.input.focus();
    }
  }

  /** Reset stale input when navigating by position. */
  private browse(index: number) {
    if (!this.keys[index]) { return; }
    this.input.value = '';
    void this.open(index);
  }
}

/** Initialize a single server-rendered explorer. */
export function mount(root: HTMLElement) {
  new Viewer(root).start();
}
