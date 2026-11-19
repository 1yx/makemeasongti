import fs from 'node:fs';
import {launchBrowser, withStaticServer} from './validation-browser.mjs';
import {root} from './validation-inputs.mjs';

const [file, port = '4401'] = process.argv.slice(2);
if (!file || !/^\d+$/.test(port)) throw Error('Usage: node scripts/browser-check.mjs <payload.js> [port]');
const script = fs.readFileSync(new URL(file, root), 'utf8');
const match = script.match(/tab\.evaluate\(([\s\S]*)\);[^}]*\}\s*finally/);
if (!match) throw Error('Expected a tab.evaluate payload in ' + file);
const report = await withStaticServer(Number(port), async origin => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.route(origin + '/__validation__', route => route.fulfill({contentType: 'text/html', body: '<!doctype html>'}));
    await page.goto(origin + '/__validation__');
    return await page.evaluate('(' + match[1].trim() + ')()');
  } finally { await browser.close(); }
});
console.log(JSON.stringify(report));
