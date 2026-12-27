import songti = require('makemeasongti')
import sample = require('makemeasongti/glyphs/86ef.json')

const result: Promise<songti.Glyph | undefined> = songti.getCharacter('蛯')
const point: songti.Point | undefined = sample.medians[0]?.[0]
