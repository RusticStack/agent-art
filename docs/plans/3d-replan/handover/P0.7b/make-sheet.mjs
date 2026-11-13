// Builds a labelled contact sheet from a JSON spec. Not product code.
// Usage: node make-sheet.mjs <spec.json>
// spec: { out, title, rowHeight?, rows: [ { label, items: [ { file, caption, crop?: {left,top,width,height} } ] } ] }
import { readFileSync, existsSync } from 'node:fs'
import { sharp } from './lib.mjs'

const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const RH = spec.rowHeight || 260
const CAP = 34, GAP = 8, HEAD = 40, ROWHEAD = 24
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
const comps = []
let y = HEAD, maxW = 600
for (const row of spec.rows) {
  comps.push({ svg: `<text x="8" y="${y + 17}" font-size="16" font-family="Arial" font-weight="bold" fill="#ffd060">${esc(row.label)}</text>` })
  y += ROWHEAD
  let x = GAP
  for (const it of row.items) {
    if (!existsSync(it.file)) { comps.push({ svg: `<text x="${x}" y="${y + 20}" font-size="13" font-family="Arial" fill="#f66">missing: ${esc(it.caption)}</text>` }); x += 200; continue }
    let im = sharp(it.file)
    if (it.crop) im = im.extract(it.crop)
    const buf = await im.resize({ height: RH }).png().toBuffer()
    const { width } = await sharp(buf).metadata()
    comps.push({ input: buf, left: x, top: y })
    const lines = String(it.caption).split('\n')
    comps.push({ svg: lines.map((l, k) => `<text x="${x}" y="${y + RH + 14 + k * 14}" font-size="12" font-family="Arial" fill="#ddd">${esc(l)}</text>`).join('') })
    x += width + GAP
  }
  maxW = Math.max(maxW, x)
  y += RH + CAP + GAP
}
const W = maxW, H = y
const svgAll = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="8" y="26" font-size="20" font-family="Arial" font-weight="bold" fill="#fff">${esc(spec.title)}</text>${comps.filter((c) => c.svg).map((c) => c.svg).join('')}</svg>`
await sharp({ create: { width: W, height: H, channels: 3, background: '#1a1a1e' } })
  .composite([...comps.filter((c) => c.input), { input: Buffer.from(svgAll), left: 0, top: 0 }])
  .png()
  .toFile(spec.out)
console.log('sheet', spec.out, W, H)
