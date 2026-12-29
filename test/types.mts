import { getCharacter, type Glyph } from 'makemeasongti'
import extra from 'makemeasongti/glyphs/2c27c.json' with { type: 'json' }
import catalogue from 'makemeasongti/catalogue.json' with { type: 'json' }
import summary from 'makemeasongti/summary.json' with { type: 'json' }

const lookup: Promise<Glyph | undefined> = getCharacter('蛯')
const remote = await getCharacter('𬉼', 'https://example.invalid/glyphs/')
const first: string | undefined = remote?.centerline[0]
const single: Glyph = extra
const code: string | undefined = catalogue['蛯']?.seq
const count: number | undefined = summary.conflicts['䌷']?.used

// @ts-expect-error A lookup can miss.
const required: Glyph = await getCharacter('字')
const drift: number = summary.centerline.max_drift_px_at_100
// @ts-expect-error Centerlines are SVG paths.
const invalid: Glyph = { char: '一', strokes: ['M 10 50 L 90 50 Z'], centerline: [[[10, 50], [90, 50]]] }
// @ts-expect-error Look up a character, not a numeric code point.
getCharacter(0x86ef)
// @ts-expect-error The JSON subpath returns SVG strings too.
const wrong: number = extra.centerline[0]!
