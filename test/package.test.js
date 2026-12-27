'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { getCharacter } = require('makemeasongti')
const catalogue = require('makemeasongti/catalogue.json')

test('load the same glyph via ESM, CommonJS and the public JSON subpath', async () => {
  const esm = await import('makemeasongti')
  const glyph = require('makemeasongti/glyphs/86ef.json')
  assert.deepEqual(await esm.getCharacter('蛯'), glyph)
  assert.deepEqual(await getCharacter('蛯'), glyph)
  assert.equal(glyph.strokes.length, 12)
  assert.equal(glyph.medians.length, catalogue['蛯'].seq.length)
})

test('the vertical in 袴 meets the full diagonal of the second stroke', async () => {
  const { strokes } = await getCharacter('袴')
  // The two original outline corners delimit one shared edge. A clipped
  // shaft can cover the right area in the composite and still obscure it.
  const top = '250.88 437.248'
  const bottom = '190.464 359.424'
  assert.ok(strokes[1].includes(top + ' L ' + bottom))
  assert.ok(strokes[2].includes(bottom + ' L ' + top))
})

test('report differences between source counts and published strokes', async () => {
  const { conflicts } = require('makemeasongti/summary.json')
  assert.equal(Object.keys(conflicts).length, 11)
  for (const [key, { csv, used }] of Object.entries(conflicts)) {
    assert.notEqual(csv, used)
    assert.equal((await getCharacter(key)).strokes.length, used)
  }
})

test('match Unicode scalars exactly, including supplementary and compatibility forms', async () => {
  const extra = require('makemeasongti/glyphs/2c27c.json')
  assert.deepEqual(await getCharacter('𬉼'), extra)
  for (const character of ['裏', '裏']) {
    assert.equal((await getCharacter(character)).char, character)
  }
  for (const missing of ['', '汉字', 'A', '😀', '../', '\ud800', null]) {
    assert.equal(await getCharacter(missing), undefined)
  }
})

test('fetch one glyph from an explicit directory and surface server errors', async t => {
  const glyph = await getCharacter('𬉼')
  const directory = 'https://example.invalid/assets/glyphs'
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const urls = []
  const responses = [
    new Response(JSON.stringify(glyph)),
    new Response(null, { status: 404 }),
    new Response(null, { status: 503 }),
    new Response(JSON.stringify({ char: '一' }))
  ]
  globalThis.fetch = async url => {
    urls.push(String(url))
    return responses.shift()
  }
  assert.deepEqual(await getCharacter('𬉼', directory), glyph)
  assert.equal(await getCharacter('汉字', directory), undefined)
  assert.equal(await getCharacter('\ud800', directory), undefined)
  assert.equal(await getCharacter('A', directory), undefined)
  await assert.rejects(getCharacter('蛯', directory), /503/)
  await assert.rejects(getCharacter('蛯', directory), /Unexpected character/)
  assert.deepEqual(urls, ['2c27c', '41', '86ef', '86ef'].map(hex => directory + '/' + hex + '.json'))
})
