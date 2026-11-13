// Trial script (not product code). Draws a labelled pixel grid over each picture so prompts can be chosen by eye.
// Usage: node grid.mjs <list file: label|path per line> <out dir>
import sharp from 'sharp'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const [, , listFile, outDir] = process.argv
mkdirSync(outDir, { recursive: true })
for (const line of readFileSync(listFile, 'utf8').split(/\r?\n/).filter(Boolean)) {
  const [label, path] = line.split('|')
  const meta = await sharp(path).metadata()
  const W = meta.width, H = meta.height
  const step = W > 1200 ? 100 : 50
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`
  for (let x = 0; x < W; x += step) svg += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${x % (step * 5) ? '#0ff' : '#ff0'}" stroke-opacity="0.5" stroke-width="1"/><text x="${x + 2}" y="${14}" fill="#ff0" font-size="13" font-family="Arial" stroke="#000" stroke-width="0.6">${x}</text>`
  for (let y = 0; y < H; y += step) svg += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${y % (step * 5) ? '#0ff' : '#ff0'}" stroke-opacity="0.5" stroke-width="1"/><text x="2" y="${y + 13}" fill="#ff0" font-size="13" font-family="Arial" stroke="#000" stroke-width="0.6">${y}</text>`
  svg += '</svg>'
  await sharp(path).composite([{ input: Buffer.from(svg) }]).png().toFile(join(outDir, `${label}.png`))
  console.log(label, W, H)
}
