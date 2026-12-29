# Make Me a Songti · SVG 笔顺动画

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/gh-pages/README-en.md) · [在线体验笔顺播放器](https://1yx.github.io/makemeasongti/)

[gh-pages 分支](https://github.com/1yx/makemeasongti/tree/gh-pages)用 Astro 和 TypeScript 演示 [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti/) 的笔顺播放。选「给我造个宋体」中的任一字，点缩略图可单独循环这一笔，再点同一张恢复整字播放。大字可暂停或继续。开启「减少动态效果」时先显示静态字形。

[演示代码](https://github.com/1yx/makemeasongti/blob/gh-pages/src/lib/playback.ts)直接调用 [main 中的 SVG 播放器](https://github.com/1yx/makemeasongti/blob/main/animation.mjs)。选择一笔后，可复制的 JavaScript 示例也会保留该笔的原始索引和配色。页面下方可拖动进度条，对比「袴」的第三笔和末笔。两幅图共用轮廓和中线，只有着色时机不同。

要查阅全部 11,062 个字或复制、下载 JSON、SVG 和中线，请到[主站数据查阅页](https://chinese-typing-practice.com/projects/makemeasongti/explorer/)。

## 本地运行

需要 Node.js 22.23.4 或更新版本和 pnpm 12。检出配套的 main 分支及其 `volume/`。本页使用 `makemeasongti` 2.0.1 的 SVG 中线和播放器。建议使用默认工作树布局，这样编辑器也能直接读取 [TypeScript 声明](https://github.com/1yx/makemeasongti/blob/main/animation.d.mts)。

```sh
# 在 main 根目录建立 web 工作树。已有工作树时跳过第一行。
git worktree add .worktrees/web gh-pages
cd .worktrees/web
pnpm install --frozen-lockfile
pnpm dev
```

默认读取 `../../volume`，从它的上级目录加载 `animation.mjs` 和 `stroke-motion.mjs`。使用其他目录时，设置 `SONGTI_VOLUME=/path/to/main/volume`。也可在应用内安装打好的本地包，将该变量指向包内的 `volume/`。

## 构建与预览

```sh
export SITE_BASE=/makemeasongti/
pnpm build
pnpm preview
```

生产构建只输出播放演示、示例数据及许可声明。静态文件位于 `dist/`，无需运行时数据服务。部署到根路径时省略 `SITE_BASE`。需要保留多份构建时，运行 [`sh build.sh ../../volume`](https://github.com/1yx/makemeasongti/blob/gh-pages/build.sh)，脚本会输出独立的 `dist.*` 路径。

## 发布到 GitHub Pages

GitHub Pages 从 `gh-pages` 分支的 `/docs` 目录发布。运行 `pnpm build:pages` 重新生成该目录，检查后将源码和 `docs/` 一起提交并推送。`docs/.nojekyll` 让 GitHub 直接提供 `_astro/` 下的脚本和样式。

## 共享查阅组件与测试

[CharacterViewer](https://github.com/1yx/makemeasongti/blob/gh-pages/src/components/CharacterViewer.astro)、[SourceGuide](https://github.com/1yx/makemeasongti/blob/gh-pages/src/components/SourceGuide.astro) 和[样式表](https://github.com/1yx/makemeasongti/blob/gh-pages/src/styles/viewer.css)供主站复用。查阅组件可以内嵌首屏样例，并按指定的 npm 版本从 jsDelivr 或 UNPKG 读取其余数据。`onGlyph` 报告当前字和用户明确选中的笔号。自动播放不改变选择，`selectStroke(viewer, null)` 取消选择。

```sh
pnpm check
pnpm exec playwright install chromium
pnpm test
```

[浏览器测试](https://github.com/1yx/makemeasongti/tree/gh-pages/tests)验证单笔循环、恢复整字、代码复制、笔头与转折、键盘和触屏操作。测试构建另加一个查字页和本地字库，用于核对异步查字、来源锚点和失败重试。

## 许可与署名

页面和构建脚本采用 [MIT](https://github.com/1yx/makemeasongti/blob/gh-pages/LICENSE) 许可。字稿由 [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti) 提供，项目原创部分采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。字体等第三方材料的条款见[数据许可与署名](https://github.com/1yx/makemeasongti/blob/main/LICENSE.md)。

[数据构建逻辑](https://github.com/1yx/makemeasongti/blob/gh-pages/src/lib/volume.ts)会复制代码许可。使用 main 分支的 `volume/` 时，构建目录的 `data-license/` 还会保留数据说明、署名示例和上游许可。使用自行生成的整卷时，请按其数据来源补齐许可和署名。
