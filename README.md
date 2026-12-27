# Make Me a Songti · 逐笔查阅页

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/web/README-en.md)

[web 分支](https://github.com/1yx/makemeasongti/tree/web)用 Astro 和 TypeScript 构建静态查阅页，界面沿用 [Chinese Typing Practice](https://chinese-typing-practice.com/) 的设计。构建时按[字表索引](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json)的顺序将笔顺和轨迹来源每 128 字分成一页。浏览器按需加载对应的来源页和[单字文件](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs)。

输入「蛯」、`U+86EF` 或 `0x86EF` 都能查到「蛯」，也可在页面地址末尾加 `#蛯`。左右方向键切换汉字。页面自动循环书写，点缩略图从选中笔画继续，点大字暂停或恢复。米字格下方可切换逐笔配色和中线，缩略图始终只显示笔画轮廓。系统开启减少动态效果时先显示整字。点击笔顺或轨迹来源可跳到同页的来源说明。

## 本地运行

需要 Node.js 22.23.4 或更新版本和 pnpm 12。在本工作树根目录执行命令。默认从 `../../volume` 读取 [main 分支的成稿](https://github.com/1yx/makemeasongti/tree/main/volume)。单独检出两个分支时，先用 `export SONGTI_VOLUME=/path/to/main/volume` 指定成稿目录。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## 构建与预览

```sh
pnpm build
pnpm preview
```

将 `dist/` 作为静态目录通过 HTTP 或 HTTPS 提供。部署到子路径时，构建和预览使用同一组设置。

```sh
export SITE_BASE=/projects/makemeasongti/explorer/
pnpm build
pnpm preview
```

独立构建将单字文件和来源索引留在本地。嵌入其他 Astro 页面时，可以给 [CharacterViewer](https://github.com/1yx/makemeasongti/blob/web/src/components/CharacterViewer.astro) 传入精确的 npm 版本、同版的首屏字稿和字表。组件在本地展示示例，查其他字时优先请求 jsDelivr，失败后请求同版 UNPKG。请一并放入[来源说明](https://github.com/1yx/makemeasongti/blob/web/src/components/SourceGuide.astro)和[样式表](https://github.com/1yx/makemeasongti/blob/web/src/styles/viewer.css)。

若需保留每次的构建结果，可执行 `sh build.sh ../../volume`。[构建脚本](https://github.com/1yx/makemeasongti/blob/web/build.sh)每次创建一个新的 `dist.*` 目录，并将目录路径输出到标准输出。更新成稿后需重新构建。

## 验证

```sh
pnpm check
pnpm exec playwright install chromium
pnpm test
```

[浏览器测试](https://github.com/1yx/makemeasongti/tree/web/tests)在本机启动独立的子路径预览，检查查字、逐笔播放、慢速加载、失败重试、键盘操作和响应式布局。

## 许可与署名

页面和构建脚本采用 [MIT](https://github.com/1yx/makemeasongti/blob/web/LICENSE) 许可。字稿由 [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti) 提供，项目原创部分采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。字体等第三方材料的条款见[数据许可与署名](https://github.com/1yx/makemeasongti/blob/main/LICENSE.md)。

[数据构建逻辑](https://github.com/1yx/makemeasongti/blob/web/src/lib/volume.ts)会复制代码许可。使用 main 分支的 `volume/` 时，构建目录的 `data-license/` 还会保留数据说明、署名示例和上游许可。使用自行生成的整卷时，请按其数据来源补齐许可和署名。
