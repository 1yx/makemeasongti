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
assert.equal(summary.centerline.flagged, 0)
for (const key of ['source', 'inspector']) assert.match(summary.centerline[key], /^[a-f0-9]{64}$/)

let total = 0
let curves = 0
let maxDrift = 0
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
  // Publication converts the inspected points to SVG. The independent curve
  // check binds the new bytes to the inspected drawing, stroke by stroke.
  assert.equal(proof.centerline.source, proof.sha256, file + ' has a different point source')
  assert.equal(proof.centerline.published, proof.published, file + ' has a different path digest')
  assert.deepEqual(proof.centerline.issues, [], file)
  assert(Number.isFinite(proof.centerline.max_drift) && proof.centerline.max_drift >= 0, file)
  maxDrift = Math.max(maxDrift, proof.centerline.max_drift)
  assert.deepEqual(proof.decision.issues, [], file)
  assert.equal(proof.decision.norm.code, catalogue[character].seq, file)
  assert.equal(proof.decision.norm.standard, catalogue[character].reference, file)
  assert.equal(proof.decision.trajectory, catalogue[character].trajectory, file)
  assert.equal(proof.decision.points, glyph.strokes.length, file)
  assert.equal(glyph.char, character, file)
  assert.equal(catalogue[character].status, 'passed', file)
  assert.equal(glyph.strokes.length, catalogue[character].seq.length, file)
  assert.deepEqual(Object.keys(glyph).sort(), ['centerline', 'char', 'strokes'], file)
  assert(Array.isArray(glyph.centerline) && Array.isArray(glyph.strokes), file)
  assert.equal(glyph.centerline.length, glyph.strokes.length, file)
  let curved = 0
  for (const path of glyph.centerline) {
    assert(typeof path === 'string' && path.startsWith('M ') && !/[MZ]/.test(path.slice(1)), file)
    if (/[QC]/.test(path)) curved++
  }
  assert.equal(proof.centerline.curved, curved, file)
  curves += curved
  total += glyph.strokes.length
}
assert.equal(total, summary.strokes)
assert.equal(curves, summary.centerline.curved)
assert.equal(maxDrift, summary.centerline.max_drift)
assert.equal(maxDrift * 100 / 1024, summary.centerline.max_drift_px_at_100)
assert.equal(graphics.digest('hex'), summary.graphics, 'glyphs differ from the inspected volume')
console.error(`Checked ${keys.length} characters and ${total} strokes.`)
