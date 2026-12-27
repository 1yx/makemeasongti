# Make Me a Songti explorer

[简体中文](https://github.com/1yx/makemeasongti/blob/web/README.md) · **English**

The [web branch](https://github.com/1yx/makemeasongti/tree/web) uses Astro and TypeScript to build a static [character explorer](https://chinese-typing-practice.com/projects/makemeasongti/explorer/). Its interface follows [Chinese Typing Practice](https://chinese-typing-practice.com/). A standalone build groups stroke order and trajectory references into pages of 128 characters in [catalogue order](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json). The browser requests the appropriate reference page and [character file](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs) on demand.

Search for 蛯, `U+86EF` or `0x86EF`, or append `#蛯` to the page URL. Use the arrow keys to browse. The large character writes itself in a loop. Choose a thumbnail to continue from that stroke, or tap the large drawing to pause and resume. The color and centerline options affect the large drawing. Thumbnails show outlines only. With reduced motion enabled, the page starts with a static glyph. Follow the order and path source links to their explanations on the same page.

## Local development

Use Node.js 22.23.4 or newer and pnpm 12. Run the following commands at the root of the web checkout. The default input is [the main branch volume](https://github.com/1yx/makemeasongti/tree/main/volume) at `../../volume`. If the branches are in separate directories, set `export SONGTI_VOLUME=/path/to/main/volume` first.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## Build and preview

```sh
pnpm build
pnpm preview
```

Serve `dist/` over HTTP or HTTPS. Use the same base path for both build and preview when deploying under a subdirectory.

```sh
export SITE_BASE=/projects/makemeasongti/explorer/
pnpm build
pnpm preview
```

The standalone build serves all drawings and source pages locally. An Astro host can supply [CharacterViewer](https://github.com/1yx/makemeasongti/blob/web/src/components/CharacterViewer.astro) with an exact npm version, a matching first drawing and a character list. The initial example is local. Subsequent searches use jsDelivr and fall back to UNPKG at the same version. Include the [source guide](https://github.com/1yx/makemeasongti/blob/web/src/components/SourceGuide.astro) and [viewer styles](https://github.com/1yx/makemeasongti/blob/web/src/styles/viewer.css) in the host page.

Run `sh build.sh ../../volume` to keep successive builds. The [script](https://github.com/1yx/makemeasongti/blob/web/build.sh) creates a fresh `dist.*` directory and prints the output path. Rebuild whenever the source volume changes.

## Verification

```sh
pnpm check
pnpm exec playwright install chromium
pnpm test
```

The [browser tests](https://github.com/1yx/makemeasongti/tree/web/tests) run a separate local preview under a subpath and cover search, looping, direct stroke selection, source links, slow initialization, retries, keyboard navigation and responsive layouts.

## License and attribution

The viewer and build scripts use the [MIT License](https://github.com/1yx/makemeasongti/blob/web/LICENSE). Character drawings by [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti). Original contributions licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [data license](https://github.com/1yx/makemeasongti/blob/main/LICENSE-en.md) for font and third-party terms.

The [build logic](https://github.com/1yx/makemeasongti/blob/web/src/lib/volume.ts) copies the code license. For the main branch volume, the output also contains data notices, attribution examples and upstream licenses under `data-license/`. Supply the corresponding notices and terms when using a different volume.
