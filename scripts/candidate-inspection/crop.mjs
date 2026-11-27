// 放大查看渲染图的局部：node scripts/candidate-inspection/crop.mjs 图.png x0 y0 x1 y1 输出.png（坐标为 1024 像素渲染图的像素坐标，左上为原点）
import {chromium} from 'playwright';
import fs from 'node:fs';
const [file, x0, y0, x1, y1, out] = process.argv.slice(2);
const S = Math.max(1, Math.floor(1000 / Math.max(x1 - x0, y1 - y0)));
const browser = await chromium.launch();
const page = await browser.newPage({viewport: {width: (x1 - x0) * S, height: (y1 - y0) * S}});
const b64 = fs.readFileSync(file).toString('base64');
await page.setContent(`<body style="margin:0;overflow:hidden"><img src="data:image/png;base64,${b64}" style="position:absolute;left:${-x0 * S}px;top:${-y0 * S}px;width:${1024 * S}px">`);
await page.screenshot({path: out});
await browser.close();
console.log(out);
