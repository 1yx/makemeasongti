'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, readdirSync, lstatSync } = require('node:fs')
const { join } = require('node:path')
const checksums = require('../volume/checksums.json')

// Bind each distribution file to the drawing inspected by the engine.
function checkedBytes(relative) {
  const file = join(__dirname, '..', 'volume', relative)
  assert(lstatSync(file).isFile(), relative)
  const bytes = readFileSync(file)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), checksums[relative], relative)
  return bytes
}

function checkedJSON(relative) {
  return JSON.parse(checkedBytes(relative))
}

const summary = checkedJSON('summary.json')
checkedBytes('graphics.txt')
assert.equal(checksums['graphics.txt'], summary.graphics, 'graphics.txt differs from the inspected volume')
const catalogue = checkedJSON('catalogue.json')
const proofs = checkedBytes('evidence.jsonl').toString('utf8').trimEnd().split('\n')
const keys = Object.keys(catalogue)
assert.equal(proofs.length, keys.length, 'evidence.jsonl')
assert.equal(keys.length, summary.glyphs)
assert.equal(keys.length, summary.passed)
const files = new Set(readdirSync(join(__dirname, '..', 'volume', 'glyphs'))
  .filter(name => name.endsWith('.json')))
assert.equal(files.size, keys.length)

const graphics = createHash('sha256')
let total = 0
for (const [index, character] of keys.entries()) {
  assert.equal([...character].length, 1)
  const file = character.codePointAt(0).toString(16) + '.json'
  assert(files.has(file), file)
  const relative = 'glyphs/' + file
  const bytes = checkedBytes(relative)
  graphics.update(bytes)
  const glyph = JSON.parse(bytes)
  const proof = JSON.parse(proofs[index])
  assert.equal(proof.char, character, file)
  assert.equal(proof.published, checksums[relative], file + ' differs from the verified export')
  assert.equal(proof.sha256, proof.published, file + ' differs from the inspected drawing')
  assert.deepEqual(proof.decision.issues, [], file)
  assert.equal(proof.decision.norm.code, catalogue[character].seq, file)
  assert.equal(proof.decision.norm.standard, catalogue[character].reference, file)
  assert.equal(proof.decision.trajectory, catalogue[character].trajectory, file)
  assert.equal(proof.decision.points, glyph.strokes.length, file)
  assert.equal(glyph.char, character, file)
  assert.equal(catalogue[character].status, 'passed', file)
  assert.equal(glyph.strokes.length, catalogue[character].seq.length, file)
  assert.equal(glyph.medians.length, glyph.strokes.length, file)
  total += glyph.strokes.length
}
assert.equal(total, summary.strokes)
assert.equal(graphics.digest('hex'), summary.graphics, 'glyphs differ from the inspected volume')
console.error(`Checked ${keys.length} characters and ${total} strokes.`)
