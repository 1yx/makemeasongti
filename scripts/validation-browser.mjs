import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {root} from './validation-inputs.mjs';

export async function launchBrowser() {
  try { return await chromium.launch(); }
  catch (error) {
    if (!String(error).includes("Executable doesn't exist")) throw error;
    return chromium.launch({channel: 'chrome'});
  }
}

export async function withStaticServer(port, use) {
  const directory = fileURLToPath(root);
  const types = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.html': 'text/html'};
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      const file = path.resolve(directory, '.' + pathname);
      if (!file.startsWith(directory)) { res.writeHead(404).end(); return; }
      const content = await fs.readFile(file);
      res.writeHead(200, {'Content-Type': types[path.extname(file)] || 'application/octet-stream'}).end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  try { return await use(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
