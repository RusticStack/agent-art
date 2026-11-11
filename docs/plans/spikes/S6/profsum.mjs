// Summarise a V8 .cpuprofile: top functions by self time and by inclusive time, with file:line (1-based).
// usage: node profsum.mjs <file.cpuprofile> [topN=25]
import fs from 'node:fs';

const file = process.argv[2], top = Number(process.argv[3] ?? 25);
const prof = JSON.parse(fs.readFileSync(file, 'utf8'));
const byId = new Map(prof.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of prof.nodes) for (const c of n.children || []) parent.set(c, n.id);
const keyOf = (n) => {
  const f = n.callFrame;
  const url = f.url.replace(/^file:\/\/\/.*\/src\//, 'src/').replace(/^file:\/\/\/.*\/S6\//, 'S6/');
  return `${f.functionName || '(anonymous)'}  ${url}:${f.lineNumber + 1}`;
};
const self = new Map(), incl = new Map();
let total = 0;
for (let i = 0; i < prof.samples.length; i++) {
  const dt = (prof.timeDeltas[i] || 0) / 1000; // ms
  total += dt;
  const n = byId.get(prof.samples[i]);
  const k = keyOf(n);
  self.set(k, (self.get(k) || 0) + dt);
  const seen = new Set();
  for (let id = n.id; id !== undefined; id = parent.get(id)) {
    const kk = keyOf(byId.get(id));
    if (seen.has(kk)) continue;
    seen.add(kk);
    incl.set(kk, (incl.get(kk) || 0) + dt);
  }
}
const show = (m, title, filt) => {
  console.log(`\n${title} (total ${total.toFixed(0)} ms)`);
  for (const [k, v] of [...m].filter(([k]) => !filt || filt.test(k)).sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${v.toFixed(0).padStart(8)} ms ${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
};
show(self, 'SELF time');
show(incl, 'INCLUSIVE time (src/ functions only)', /src\//);
