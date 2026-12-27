'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, readdirSync, lstatSync } = require('node:fs')
const { join } = require('node:path')
const checksums = require('../volume/checksums.json')

// Check only the distribution inputs. Independent drawing QA lives in the engine.
function checkedJSON(relative) {
  const file = join(__dirname, '..', 'volume', relative)
  assert(lstatSync(file).isFile(), relative)
  const bytes = readFileSync(file)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), checksums[relative], relative)
  return JSON.parse(bytes)
}

const summary = checkedJSON('summary.json')
const catalogue = checkedJSON('catalogue.json')
const keys = Object.keys(catalogue)
assert.equal(keys.length, summary.glyphs)
assert.equal(keys.length, summary.passed)
const files = new Set(readdirSync(join(__dirname, '..', 'volume', 'glyphs'))
  .filter(name => name.endsWith('.json')))
assert.equal(files.size, keys.length)

let total = 0
for (const character of keys) {
  assert.equal([...character].length, 1)
  const file = character.codePointAt(0).toString(16) + '.json'
  assert(files.has(file), file)
  const glyph = checkedJSON('glyphs/' + file)
  assert.equal(glyph.char, character, file)
  assert.equal(catalogue[character].status, 'passed', file)
  assert.equal(glyph.strokes.length, catalogue[character].seq.length, file)
  assert.equal(glyph.medians.length, glyph.strokes.length, file)
  total += glyph.strokes.length
}
assert.equal(total, summary.strokes)
console.error(`Checked ${keys.length} characters and ${total} strokes.`)
