// Hot source lines of one function from a .cpuprofile (positionTicks). usage: node lines.mjs <file> <functionName> [urlSubstring]
import fs from 'node:fs';

const [file, fn, urlPart = ''] = process.argv.slice(2);
const prof = JSON.parse(fs.readFileSync(file, 'utf8'));
const ticks = new Map();
let tot = 0;
for (const n of prof.nodes) {
  if (n.callFrame.functionName === fn && n.callFrame.url.includes(urlPart)) {
    for (const p of n.positionTicks || []) { ticks.set(p.line, (ticks.get(p.line) || 0) + p.ticks); tot += p.ticks; }
  }
}
for (const [l, t] of [...ticks].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`line ${l}: ${((t / tot) * 100).toFixed(1)}%`);
