import { getCharacter, type Glyph, type Point } from 'makemeasongti'
import extra from 'makemeasongti/glyphs/2c27c.json' with { type: 'json' }
import catalogue from 'makemeasongti/catalogue.json' with { type: 'json' }
import summary from 'makemeasongti/summary.json' with { type: 'json' }

const lookup: Promise<Glyph | undefined> = getCharacter('蛯')
const remote = await getCharacter('𬉼', 'https://example.invalid/glyphs/')
const first: Point | undefined = remote?.medians[0]?.[0]
const single: Glyph = extra
const code: string | undefined = catalogue['蛯']?.seq
const count: number | undefined = summary.conflicts['䌷']?.used

// @ts-expect-error A lookup can miss.
const required: Glyph = await getCharacter('字')
// @ts-expect-error A stroke point is a pair, not an arbitrary list.
const invalid: Point = [1, 2, 3]
// @ts-expect-error Look up a character, not a numeric code point.
getCharacter(0x86ef)
// @ts-expect-error The JSON subpath has the same typed points as a lookup.
const wrong: string = extra.medians[0]![0]![0]
