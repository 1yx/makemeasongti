import fs from 'node:fs';
import {createHash} from 'node:crypto';

export const root = new URL('../', import.meta.url);
export const bytes = file => fs.readFileSync(new URL(file, root));
export const read = file => bytes(file).toString('utf8');
export const json = file => JSON.parse(read(file));
export const sha = value => createHash('sha256').update(value).digest('hex');
export const lines = text => text.split(/\r?\n/).filter(line => line.trim());
export const gscTiers = () => [1, 2, 3].map(tier => lines(read(`vendor/gsc/gsc_tier_${tier}.txt`)).map(line => line.trim().split(/\s+/).at(-1)));
export const tsvPath = 'vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv';
export const codeKey = '笔顺码（1横2竖3撇4点/捺5折）';
export function tsvRows() {
  const [header, ...rows] = lines(read(tsvPath).replace(/^\ufeff/, ''));
  const keys = header.split('\t');
  return rows.map(line => {
    const cells = line.split('\t');
    return Object.fromEntries(keys.map((key, i) => [key, cells[i]]));
  });
}
export const medianFiles = () => fs.readdirSync(new URL('vendor/makemeahanzi-medians/', root)).filter(file => file.endsWith('.json')).sort();
export const medianChars = () => new Set(medianFiles().map(file => file.slice(0, -5)));
