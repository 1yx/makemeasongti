// Native module imports resolve alongside the data. Bundlers can supply a public directory.
export async function getCharacter(character, glyphsURL = './volume/glyphs/') {
  if (typeof character !== 'string' || !/^[^\uD800-\uDFFF]$/u.test(character)) return undefined
  const directory = new URL(glyphsURL, import.meta.url)
  if (!directory.pathname.endsWith('/')) directory.pathname += '/'
  const file = character.codePointAt(0).toString(16) + '.json'
  const response = await fetch(new URL(file, directory))
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`Failed to load ${file} (HTTP ${response.status})`)
  const glyph = await response.json()
  if (glyph?.char !== character) throw new Error(`Unexpected character in ${file}`)
  if (!Array.isArray(glyph.strokes) || !glyph.strokes.length ||
      !Array.isArray(glyph.centerline) || glyph.centerline.length !== glyph.strokes.length ||
      !glyph.centerline.every(path => typeof path === 'string' && path.trimStart().startsWith('M'))) {
    throw new Error(`Invalid centerline data in ${file}`)
  }
  return glyph
}
