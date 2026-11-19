import fs from 'node:fs';
import {read} from './validation-inputs.mjs';

export const geometry = () => read('scripts/technical-validation/geometry.js').split('\nexport {')[0];
export const inlineModule = source => source.split('\n').filter(line => !line.startsWith('import ')).join('\n').split('\nexport {')[0];
export function preview(directory, data, code, page = fs.readFileSync(new URL('index.html', directory), 'utf8')) {
  const tag = '<script type="module" src="experiment.js"></script>';
  if (!page.includes(tag)) throw Error('Missing experiment script tag');
  const encoded = JSON.stringify(data).replaceAll('</', '<\\/');
  fs.writeFileSync(new URL('preview.html', directory), page.replace(tag,
    () => `<script id="sampleData" type="application/json">${encoded}</script><script type="module">${code}</script>`));
}
