# Make Me a Songti · SVG stroke animation

[简体中文](https://github.com/1yx/makemeasongti/blob/gh-pages/README.md) · **English** · [Try the SVG stroke player](https://1yx.github.io/makemeasongti/)

The [gh-pages branch](https://github.com/1yx/makemeasongti/tree/gh-pages) demonstrates [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti/) with Astro and TypeScript. Choose a character from 给我造个宋体. Select a thumbnail to loop one stroke in its original color. Select it again to replay the whole character. Tap the large drawing to pause or resume. With reduced motion enabled the page starts with a static drawing.

The [demo](https://github.com/1yx/makemeasongti/blob/gh-pages/src/lib/playback.ts) runs the [SVG player on main](https://github.com/1yx/makemeasongti/blob/main/animation.mjs). Its copyable JavaScript example follows the current character and selected stroke. Drag the slider below to compare two ways of revealing strokes 3 and 11 of 袴. Both views use the same outline and centerline.

Use the [dataset explorer](https://chinese-typing-practice.com/projects/makemeasongti/explorer/) to look up any of 11,062 characters and copy or download JSON, SVG and centerlines.

## Run locally

Use Node.js 22.23.4 or newer and pnpm 12 with the matching main checkout. The demo uses the SVG centerlines and player from `makemeasongti` 2.0.1. The default worktree layout also lets the editor find the [TypeScript declarations](https://github.com/1yx/makemeasongti/blob/main/animation.d.mts).

```sh
# From main. Skip the first command if the worktree already exists.
git worktree add .worktrees/web gh-pages
cd .worktrees/web
pnpm install --frozen-lockfile
pnpm dev
```

The build reads `../../volume` and resolves `animation.mjs` and `stroke-motion.mjs` in its parent directory. For another layout, set `SONGTI_VOLUME=/path/to/main/volume`. You can also point this variable at the `volume/` folder in a locally installed preview package.

## Build and preview

```sh
export SITE_BASE=/makemeasongti/
pnpm build
pnpm preview
```

The production build writes the animation demo, its examples and license notices to `dist/`. No runtime data service is needed. Omit `SITE_BASE` to serve at the root. Run [`sh build.sh ../../volume`](https://github.com/1yx/makemeasongti/blob/gh-pages/build.sh) to create a separate `dist.*` directory and print its location.

## Publish to GitHub Pages

GitHub Pages serves `/docs` on the `gh-pages` branch. Run `pnpm build:pages` to regenerate that directory. Review the output, then commit and push the source and `docs/` together. Keep `docs/.nojekyll` so that GitHub serves the scripts and styles under `_astro/`.

## Shared viewer and tests

The main site reuses [CharacterViewer](https://github.com/1yx/makemeasongti/blob/gh-pages/src/components/CharacterViewer.astro), [SourceGuide](https://github.com/1yx/makemeasongti/blob/gh-pages/src/components/SourceGuide.astro) and the [viewer stylesheet](https://github.com/1yx/makemeasongti/blob/gh-pages/src/styles/viewer.css). The viewer can embed its initial sample and load other characters from a pinned npm version through jsDelivr or UNPKG. `onGlyph` reports the character and explicitly selected stroke. Automatic playback leaves that selection alone. Call `selectStroke(viewer, null)` to clear it.

```sh
pnpm check
pnpm exec playwright install chromium
pnpm test
```

[Browser tests](https://github.com/1yx/makemeasongti/tree/gh-pages/tests) cover isolated loops, full replay, copyable code, tip and bend timing, keyboard controls and touch layouts. The test build adds a separate viewer fixture with local data for lookup, source links and failure recovery.

## License and attribution

The viewer and build scripts use the [MIT License](https://github.com/1yx/makemeasongti/blob/gh-pages/LICENSE). Character drawings by [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti). Original contributions licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [data license](https://github.com/1yx/makemeasongti/blob/main/LICENSE-en.md) for font and third-party terms.

The [build logic](https://github.com/1yx/makemeasongti/blob/gh-pages/src/lib/volume.ts) copies the code license. For the main branch volume, the output also contains data notices, attribution examples and upstream licenses under `data-license/`. Supply the corresponding notices and terms when using a different volume.
