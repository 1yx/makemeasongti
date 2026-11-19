import fs from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {root, bytes, read, json, sha, lines, tsvRows, tsvPath, codeKey, medianFiles} from '../validation-inputs.mjs';

function validMedians(value) {
  return Array.isArray(value) && value.length > 0 && value.every(stroke =>
    Array.isArray(stroke) && stroke.length >= 2 && stroke.every(point =>
      Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)));
}
export function audit() {
  const errors = [], chars = [], tier_counts = {};
  for (const [i, expected] of [3500, 3000, 1605].entries()) {
    const tier = i + 1;
    const rows = lines(read(`vendor/gsc/gsc_tier_${tier}.txt`));
    tier_counts[tier] = rows.length;
    if (rows.length !== expected) errors.push(`tier ${tier}: expected ${expected} rows`);
    for (const line of rows) {
      const cols = line.trim().split(/\s+/);
      if (cols.length !== 2 || [...cols[1]].length !== 1 || cols[0] !== String(chars.length + 1).padStart(4, '0'))
        errors.push(`invalid GSC row: ${line}`);
      if (cols.length === 2) chars.push(cols[1]);
    }
  }
  const gsc = new Set(chars);
  if (gsc.size !== 8105 || chars.length !== 8105) errors.push('GSC must contain exactly 8105 unique characters');
  const tsv_sha256 = sha(bytes(tsvPath)), rows = tsvRows();
  if (tsv_sha256 !== '7b63722ad80808a83a0b78ae8514c0913ebd79a726dc5b1835ca5414daa6e575') errors.push('TSV hash differs from provenance');
  if (rows.length !== 8105 || new Set(rows.map(row => row.汉字)).size !== 8105 || rows.some(row => !gsc.has(row.汉字)))
    errors.push('TSV must contain exactly the GSC character set without duplicates');
  const medians = new Map(), files = medianFiles();
  for (const file of files) {
    const char = file.slice(0, -5);
    try {
      const value = json('vendor/makemeahanzi-medians/' + file).medians;
      if ([...char].length !== 1 || !validMedians(value)) errors.push(`invalid medians: ${file}`);
      else medians.set(char, value);
    } catch (error) { errors.push(`${file}: ${error.message}`); }
  }
  if ([...medians.keys()].some(char => !gsc.has(char))) errors.push('medians contain non-GSC characters');
  const count_mismatches = [], missing_by_tier = {};
  for (const [index, row] of rows.entries()) {
    const char = row.汉字, code = row[codeKey], count = Number(row.笔画数);
    const unicode = char.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0');
    if ([...char].length !== 1 || row.Unicode !== 'U+' + unicode || count !== code?.length || !/^[1-5]+$/.test(code))
      errors.push(`TSV code/count/Unicode invalid: ${char}`);
    else if (row['笔顺（五类笔形）'] !== [...code].map(d => ['横','竖','撇','点/捺','折'][Number(d) - 1]).join('-'))
      errors.push(`TSV code/type labels differ: ${char}`);
    if (char !== chars[index] || row.总表序号 !== String(index + 1)) errors.push(`TSV order differs from GSC: ${char}`);
    if (!medians.has(char)) missing_by_tier[row.级别] = (missing_by_tier[row.级别] || 0) + 1;
    else if (medians.get(char).length !== count) count_mismatches.push({char, median_count: medians.get(char).length, tsv_count: count});
  }
  const paths = fs.readdirSync(new URL('vendor/', root), {recursive: true, withFileTypes: true})
    .filter(entry => entry.isFile()).map(entry => path.relative(fileURLToPath(root), path.join(entry.parentPath, entry.name))).sort();
  const inventory = paths.filter(file => !file.endsWith('/README.md') && !file.startsWith('vendor/makemeahanzi-medians/')).map(path => ({path, sha256: sha(bytes(path))}));
  inventory.push({path: 'vendor/makemeahanzi-medians/', sha256_sorted_names_and_contents: sha(Buffer.concat(files.flatMap(file => [Buffer.from(file + '\0'), bytes('vendor/makemeahanzi-medians/' + file), Buffer.from('\0')])))});
  const license_files = Object.fromEntries(fs.readdirSync(new URL('vendor/', root), {withFileTypes: true}).filter(e => e.isDirectory())
    .map(e => [e.name, paths.filter(file => file.startsWith('vendor/' + e.name + '/') && /license|copying|notice|arphicpl|ofl/i.test(file.split('/').at(-1)))]));
  return {gsc_count: chars.length, tier_counts, non_bmp_count: [...gsc].filter(c => c.codePointAt(0) > 0xffff).length,
    median_count: medians.size, missing_count: [...gsc].filter(c => !medians.has(c)).length, missing_by_tier,
    tsv_count: rows.length, tsv_sha256, count_mismatches, license_files, errors, inventory};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const report = audit();
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length) process.exitCode = 1;
}
