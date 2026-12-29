'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { getCharacter } = require('makemeasongti')
const catalogue = require('makemeasongti/catalogue.json')

test('the animation module loads without a DOM and validates its inputs before drawing', async () => {
  const { createStrokePlayer, strokeMotion } = await import('makemeasongti/animation')
  assert.equal(typeof strokeMotion, 'function')
  const glyph = await getCharacter('袴')
  assert.throws(() => createStrokePlayer(null, glyph), /SVG element/)
  const svg = { namespaceURI: 'http://www.w3.org/2000/svg', localName: 'svg' }
  assert.throws(() => createStrokePlayer(svg, { ...glyph, centerline: [] }), /one directed centerline/)
  assert.throws(() => createStrokePlayer(svg, glyph, { speed: 0 }), /positive/)
  assert.throws(() => createStrokePlayer(svg, { strokes: ['M0 0'], centerline: [[0, 0]] }), /index 0/)
})

test('load the same glyph via ESM, CommonJS and the public JSON subpath', async () => {
  const esm = await import('makemeasongti')
  const glyph = require('makemeasongti/glyphs/86ef.json')
  assert.deepEqual(await esm.getCharacter('蛯'), glyph)
  assert.deepEqual(await getCharacter('蛯'), glyph)
  assert.deepEqual(Object.keys(glyph).sort(), ['centerline', 'char', 'strokes'])
  assert.equal(glyph.strokes.length, 12)
  assert.ok(glyph.centerline.every(path => typeof path === 'string' && path.startsWith('M')))
  assert.equal(glyph.centerline.length, catalogue['蛯'].seq.length)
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

test('the falling stroke and level bar in 妈 retain their shared tip', async () => {
  const { strokes } = await getCharacter('妈')
  const tip = '450.56 596.992'
  // The sweep keeps the font's lower curve. The bar returns to its level baseline.
  assert.ok(strokes[1].includes(tip + ' Q 444.416 589.824 436.224 587.776'))
  assert.ok(strokes[2].includes(tip))
  assert.ok(strokes[2].includes('423.936 591.872 L 52.224 591.872'))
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
    new Response(JSON.stringify({ char: '一' })),
    new Response(JSON.stringify({ char: '蛯', strokes: ['M 1 2 L 8 2 Z'] })),
    new Response(JSON.stringify({ char: '蛯', strokes: ['M 1 2 L 8 2 Z'], centerline: [[[1, 2], [8, 2]]] }))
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
  await assert.rejects(getCharacter('蛯', directory), /Invalid centerline/)
  await assert.rejects(getCharacter('蛯', directory), /Invalid centerline/)
  assert.deepEqual(urls, ['2c27c', '41', '86ef', '86ef', '86ef', '86ef'].map(hex => directory + '/' + hex + '.json'))
})

test('reject invalid or empty centerlines before requesting a canvas', async () => {
  const { strokeMotion } = await import('makemeasongti/animation')
  for (const path of [
    null, [[0, 0], [1, 1]], '', 'M 2 3', 'L 0 1', 'M 1 2 L 1 2',
    'M 0 0 l 1 2', 'M 0 0 L 3 4 Z', 'M 0 0 Q 5 6 7', 'M 0 0 M 2 4 L 3 6',
    'M 0 0 C 1 2 3 4 5 NaN', 'M 0 0 L 1e400 20'
  ]) {
    assert.throws(() => strokeMotion(null, path), /centerline/)
  }
})

// Record the public Path2D calls. No browser or rasterizer is needed to test
// exact control points, path direction and partial traces.
function recordTrace(t) {
  const original = globalThis.Path2D
  globalThis.Path2D = class {
    commands = []
    moveTo(...p) { this.commands.push(['M', ...p]) }
    lineTo(...p) { this.commands.push(['L', ...p]) }
    quadraticCurveTo(...p) { this.commands.push(['Q', ...p]) }
    bezierCurveTo(...p) { this.commands.push(['C', ...p]) }
  }
  t.after(() => {
    if (original === undefined) delete globalThis.Path2D
    else globalThis.Path2D = original
  })
}

test('preserve the exact SVG commands and endpoints when tracing a complete stroke', async t => {
  recordTrace(t)
  const { strokeMotion } = await import('makemeasongti/animation')
  const motion = strokeMotion(null, 'M5.25,-2 L15.25 -2 Q25 5 25 50 C25 70 16 75 -4 8e1')
  assert.deepEqual(motion.frame(0), { clip: '', distance: 0 })
  assert.deepEqual(motion.trace(-1).line.commands, [['M', 5.25, -2]])
  assert.deepEqual(motion.trace(10).line.commands, [['M', 5.25, -2], ['L', 15.25, -2]])
  const complete = motion.trace()
  assert.deepEqual(complete.start, [5.25, -2])
  assert.deepEqual(complete.end, [-4, 80])
  assert.deepEqual(complete.line.commands, [
    ['M', 5.25, -2], ['L', 15.25, -2], ['Q', 25, 5, 25, 50], ['C', 25, 70, 16, 75, -4, 80]
  ])
  assert.deepEqual(motion.trace(motion.length + 100), complete)
})

test('truncate quadratic and cubic paths along the original curves', async t => {
  recordTrace(t)
  const { strokeMotion } = await import('makemeasongti/animation')
  const arc = strokeMotion(null, 'M 0 0 Q 0 100 100 100')
  const curve = strokeMotion(null, 'M 0 0 C 0 100 100 100 100 0')
  assert.ok(Math.abs(arc.length - 162.3225) < 0.1)
  assert.ok(Math.abs(curve.length - 200) < 0.1)
  for (const [motion, expected] of [
    [arc, ['Q', 0, 50, 25, 75]],
    [curve, ['C', 0, 50, 25, 75, 50, 75]]
  ]) {
    const { line, end } = motion.trace(motion.length / 2)
    assert.equal(line.commands.length, 2)
    const [, segment] = line.commands
    assert.equal(segment[0], expected[0])
    for (let i = 1; i < expected.length; i++) assert.ok(Math.abs(segment[i] - expected[i]) < 1e-8)
    assert.deepEqual(end, segment.slice(-2))
  }
})

test('use traveled distance even for collinear controls with nonuniform speed', async t => {
  recordTrace(t)
  const { strokeMotion } = await import('makemeasongti/animation')
  const motion = strokeMotion(null, 'M 100 0 C 100 0 100 0 0 0')
  assert.equal(motion.length, 100)
  for (let d = 0; d <= 100; d++) {
    const [x, y] = motion.trace(d).end
    assert.ok(Math.abs(x - (100 - d)) < 0.1)
    assert.equal(y, 0)
  }
})
