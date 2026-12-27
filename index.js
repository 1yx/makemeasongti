'use strict'

const { readFile } = require('node:fs/promises')
const { join } = require('node:path')

// Keep this entry free of eager catalogue and glyph imports.
exports.getCharacter = async function getCharacter(character, glyphsURL) {
  if (glyphsURL !== undefined) {
    const browser = await import('./browser.mjs')
    return browser.getCharacter(character, glyphsURL)
  }

  if (typeof character !== 'string' || !/^[^\uD800-\uDFFF]$/u.test(character)) return undefined
  const name = character.codePointAt(0).toString(16) + '.json'
  try {
    const text = await readFile(join(__dirname, 'volume', 'glyphs', name), 'utf8')
    return JSON.parse(text)
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}
