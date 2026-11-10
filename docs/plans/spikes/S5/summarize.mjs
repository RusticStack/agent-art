// Prints results.jsonl as one compact line per cell (or a markdown table with --md). node summarize.mjs [--md] [caseRegex]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const rows = fs.readFileSync(path.join(dir, 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const md = process.argv.includes('--md');
const re = process.argv.find((a, i) => i > 1 && a !== '--md');
const base = new Map(rows.filter((r) => r.engine === 'none').map((r) => [r.case, r]));
const fmt = (r) => {
  if (r.error) return { ms: r.timeout || /600/.test(r.error) ? '>600 s' : 'ERR', note: r.error.slice(0, 60) };
  const rep = r.report;
  return { ms: r.ms, tris: r.outTris, closed: rep ? (rep.closed && rep.flipped === 0 && rep.nmv === 0 ? 'yes' : `no (open ${rep.open}, nm ${rep.nonManifold}, flip ${rep.flipped}, nmv ${rep.nmv})`) : '', vol: r.volume !== undefined ? +r.volume.toFixed(2) : '', det: r.deterministic ? 'y' : 'n', rss: r.maxRssMB - (base.get(r.case)?.maxRssMB ?? 0), convIn: r.convIn, opMs: r.opMs, convOut: r.convOut };
};
const out = [];
for (const r of rows) {
  if (r.engine === 'none' || (re && !new RegExp(re).test(r.case))) continue;
  out.push({ case: r.case, op: r.op, engine: r.engine, inTris: r.inTris, ...fmt(r) });
}
if (md) {
  console.log('| case | op | engine | in tris | ms | out tris | closed | volume | det | +RSS MB | conv in/op/out ms |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const o of out) console.log(`| ${o.case} | ${o.op} | ${o.engine} | ${o.inTris ?? ''} | ${o.ms ?? ''} | ${o.tris ?? ''} | ${o.closed ?? o.note ?? ''} | ${o.vol ?? ''} | ${o.det ?? ''} | ${o.rss ?? ''} | ${o.convIn !== undefined ? `${o.convIn}/${o.opMs}/${o.convOut}` : ''} |`);
} else for (const o of out) console.log(JSON.stringify(o));
