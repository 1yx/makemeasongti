// Diagnostics only. Measure what an ordinary 100px Canvas actually paints.
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
const root = 'build/book_11062'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const folder = join(root, process.env.SONGTI_ORDER_OTHER === '1' ? 'order7' : process.env.SONGTI_ORDER_PRINT === '1' ? 'order6' : process.env.SONGTI_ORDER_QUAD === '1' ? 'order5' : process.env.SONGTI_ORDER_CROSS === '1' ? 'order4' : 'order3')
const records = read(join(folder, 'records.json'))
const browser = await chromium.launch()
const findings = {}
try {
  const page = await browser.newPage()
  for (const [k, metadata] of Object.entries(records)) {
    if (!metadata.changed) continue
    const original = read(join(root, 'data/font-inputs', k.codePointAt(0).toString(16)+'.json'))
    const before = read(metadata.source)
    const after = read(join(folder,'glyphs',k+'.json'))
    const metrics = await page.evaluate(paths => {
      const cv = document.createElement('canvas')
      cv.width = 100
      cv.height = 100
      const ctx = cv.getContext('2d', {willReadFrequently:true})
      function paint(lines) {
        ctx.resetTransform()
        ctx.clearRect(0,0,cv.width,cv.height)
        ctx.setTransform(100/1024, 0, 0, -100/1024, 0, 900*100/1024)
        for (const stroke of lines) ctx.fill(new Path2D(stroke))
        return ctx.getImageData(0,0,100,100).data
      }
      function difference(a,b) {
        let max = 0, sum = 0, location = null, substantial = 0
        for (let i=3;i<a.length;i+=4) {
          const delta = Math.abs(a[i]-b[i])
          if (delta>max) {
            max=delta
            location=[Math.floor(i/4)%100, Math.floor(i/400)]
          }
          if (delta>=128) substantial++
          sum+=delta
        }
        return {max, location, substantial, combinedOpacity:+(sum/255).toFixed(3)}
      }
      const [native,before,after] = paths.map(paint)
      return {before:difference(before,native),after:difference(after,native),change:difference(before,after)}
    }, [[original.path], before.strokes, after.strokes])
    findings[k] = {...metrics, source:metadata.source_sha256, candidate:metadata.draft_sha256}
  }
} finally {
  await browser.close()
}
const path = join(folder, 'display-check.json')
writeFileSync(path+'.tmp', JSON.stringify(findings))
renameSync(path+'.tmp',path)
console.log('display',Object.keys(findings).length,'max revised alpha change',
  Math.max(...Object.values(findings).map(x=>x.change.max)))
console.log('pixels changing at least half opacity',
  Object.entries(findings).filter(([,v])=>v.change.substantial>0||v.after.substantial>v.before.substantial).map(([k])=>k))
