import { createStrokePlayer, strokeMotion, type StrokePlayer } from 'makemeasongti/animation'
import song from 'makemeasongti/glyphs/5b8b.json' with { type: 'json' }

const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
const player: StrokePlayer = createStrokePlayer(svg, song, {
  color: i => i === 0 ? 'red' : 'blue', guideColor: null, autoplay: false, loop: true, speed: 1,
})
player.select(2)
player.seek(2, 0.5)
player.select(null)
player.play()
player.pause()
const position: number = player.progress
const shape = new Path2D(song.strokes[0])
const motion = strokeMotion(shape, song.centerline[0]!)
const clip: string = motion.frame(position).clip
const end: [number, number] = motion.trace(motion.length / 2).end
// @ts-expect-error The public motion API expects a single SVG path string.
strokeMotion(shape, [[10, 50], [90, 50]])
player.destroy()
// @ts-expect-error An HTML element cannot be an SVG drawing surface.
createStrokePlayer(document.body, song)
// @ts-expect-error An index must be a number or null.
player.select('2')
