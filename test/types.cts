import songti = require('makemeasongti')
import sample = require('makemeasongti/glyphs/86ef.json')

const result: Promise<songti.Glyph | undefined> = songti.getCharacter('蛯')
const path: string | undefined = sample.centerline[0]
