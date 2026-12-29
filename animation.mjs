import { strokeMotion } from './stroke-motion.mjs'

export { strokeMotion }

const namespace = 'http://www.w3.org/2000/svg'
const players = new WeakMap()
let nextId = 0

function checkDrawing(glyph) {
  const { strokes, medians } = glyph ?? {}
  if (!Array.isArray(strokes) || !strokes.length || !Array.isArray(medians) || strokes.length !== medians.length) {
    throw new TypeError('Expected one directed median per stroke')
  }
  for (let i = 0; i < strokes.length; i++) {
    const line = medians[i]
    if (typeof strokes[i] !== 'string' || !strokes[i].startsWith('M') ||
        !Array.isArray(line) || line.length < 2 ||
        !line.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) {
      throw new TypeError(`Invalid stroke or median at index ${i}`)
    }
  }
}

/** Attach a player without replacing the SVG's title, accessible name or other children. */
export function createStrokePlayer(svg, glyph, options = {}) {
  if (svg?.namespaceURI !== namespace || svg.localName !== 'svg') {
    throw new TypeError('Expected an SVG element')
  }
  checkDrawing(glyph)
  const { speed = 1, loop = true, autoplay = true, color = 'currentColor', guideColor = '#e3e7eb' } = options
  if (!Number.isFinite(speed) || speed <= 0) throw new RangeError('Speed must be positive')
  const doc = svg.ownerDocument
  const window = doc.defaultView
  if (!window?.Path2D) throw new Error('SVG playback requires a browser with Canvas Path2D')
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')

  function node(tag, attrs) {
    const el = doc.createElementNS(namespace, tag)
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
    return el
  }

  // All paths and the moving clip share the font's original upward y axis.
  const layer = node('g', { transform: 'translate(0 900) scale(1 -1)', 'fill-rule': 'evenodd' })
  let id
  do { id = `songti-clip-${++nextId}` } while (doc.getElementById(id))
  const clip = node('clipPath', { id, clipPathUnits: 'userSpaceOnUse' })
  const reveal = node('path', {})
  clip.append(reveal)
  layer.append(clip)

  const pens = glyph.strokes.map((d, i) => {
    const fill = typeof color === 'function' ? color(i) : color
    const path = node('path', { d, fill, 'data-stroke': i })
    const motion = strokeMotion(new window.Path2D(d), glyph.medians[i])
    if (guideColor) layer.append(node('path', { d, fill: guideColor }))
    return { path, motion, duration: 330 + Math.min(980, 0.65 * motion.length) }
  })
  layer.append(...pens.map(pen => pen.path))

  players.get(svg)?.destroy()
  const originalViewBox = svg.getAttribute('viewBox')
  svg.setAttribute('viewBox', '0 0 1024 1024')
  svg.append(layer)
  let playing = false
  let selected = null
  let index = 0
  let elapsed = 0
  let previous = 0
  let frame = 0
  let ended = false
  let visible = true
  let destroyed = false

  function valid(i) {
    if (!Number.isInteger(i) || i < 0 || i >= pens.length) throw new RangeError('Stroke index out of range')
  }

  function progress() {
    return Math.min(1, elapsed / pens[index].duration)
  }

  // Only the active path needs per-frame writes. A completed path has no clip.
  function paint() {
    const pen = pens[index]
    const t = progress()
    if (t >= 1) {
      pen.path.removeAttribute('clip-path')
    } else {
      reveal.setAttribute('d', pen.motion.frame(t).clip)
      pen.path.setAttribute('clip-path', `url(#${id})`)
    }
  }

  function show(i, fraction) {
    index = i
    elapsed = fraction * pens[i].duration
    for (const [n, pen] of pens.entries()) {
      pen.path.removeAttribute('clip-path')
      pen.path.style.display = n === i || (selected === null && n < i) ? '' : 'none'
    }
    paint()
  }

  function tick(now) {
    elapsed += Math.max(0, Math.min(100, now - previous)) * speed
    previous = now
    const last = index === pens.length - 1
    const hold = selected !== null ? 500 : last ? 850 : 150
    if (elapsed >= pens[index].duration + hold) {
      if (last && !loop && selected === null) {
        show(index, 1)
        ended = true
        playing = false
        return
      }
      show(selected ?? (index + 1) % pens.length, 0)
    } else {
      paint()
    }
    frame = window.requestAnimationFrame(tick)
  }

  function schedule() {
    window.cancelAnimationFrame(frame)
    if (!destroyed && playing && visible && !doc.hidden) {
      previous = window.performance.now()
      frame = window.requestAnimationFrame(tick)
    }
  }

  function restart(run) {
    playing = run
    ended = !run
    show(selected ?? (run ? 0 : pens.length - 1), run ? 0 : 1)
    schedule()
  }

  function onMotionChange() {
    if (reduced.matches) restart(false)
  }

  const observer = window.IntersectionObserver && new window.IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    schedule()
  })
  observer?.observe(svg)
  doc.addEventListener('visibilitychange', schedule)
  reduced.addEventListener('change', onMotionChange)

  const player = {
    get playing() { return playing },
    get index() { return index },
    get progress() { return progress() },
    get selected() { return selected },
    play() {
      if (destroyed || playing) return
      if (ended) return restart(true)
      playing = true
      schedule()
    },
    pause() {
      playing = false
      schedule()
    },
    select(i) {
      if (destroyed) return
      if (i !== null) valid(i)
      selected = i
      restart(!reduced.matches)
    },
    seek(i, fraction) {
      if (destroyed) return
      valid(i)
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
        throw new RangeError('Progress must be between 0 and 1')
      }
      player.pause()
      if (selected !== i) selected = null
      ended = false
      show(i, fraction)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      player.pause()
      observer?.disconnect()
      doc.removeEventListener('visibilitychange', schedule)
      reduced.removeEventListener('change', onMotionChange)
      layer.remove()
      if (originalViewBox === null) svg.removeAttribute('viewBox')
      else svg.setAttribute('viewBox', originalViewBox)
      players.delete(svg)
    },
  }

  players.set(svg, player)
  restart(autoplay && !reduced.matches)
  return player
}
