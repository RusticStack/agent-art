// Compact markdown: one row per (case, op) with the engines side by side. node table.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const rows = fs.readFileSync(path.join(dir, 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const by = new Map(rows.map((r) => [`${r.case}|${r.op}|${r.engine}`, r]));
const ok = (r) => r.report && r.report.closed && r.report.flipped === 0 && r.report.nmv === 0;
const cell = (r, withConv) => {
  if (!r) return 'n/a';
  if (r.error) return /call stack/.test(r.error) ? 'crash (stack overflow)' : r.error.startsWith('Not manifold') ? 'throws "Not manifold"' : `ERR ${r.error.slice(0, 30)}`;
  const x = `${r.ms} ms, ${r.outTris} tris${ok(r) ? '' : ` **OPEN ${r.report.open}/nm ${r.report.nonManifold}**`}`;
  return withConv ? `${x} (in ${r.convIn} / op ${r.opMs} / out ${r.convOut})` : x;
};
const cases = [...new Set(rows.filter((r) => r.engine !== 'none').map((r) => r.case))];
console.log('| case | op | in tris | robust | BSP | manifold (UV + faceID + runs) | manifold, positions only | volume robust / manifold |');
console.log('|---|---|---|---|---|---|---|---|');
for (const c of cases) for (const op of ['union', 'subtract', 'intersect', 'unionall']) {
  const rb = by.get(`${c}|${op}|robust`);
  if (!rb) continue;
  const m = by.get(`${c}|${op}|manifold`);
  const vol = rb.volume !== undefined && m?.volume !== undefined ? `${rb.volume.toFixed(2)} / ${m.volume.toFixed(2)}` : '';
  console.log(`| ${c} | ${op} | ${rb.inTris} | ${cell(rb)} | ${cell(by.get(`${c}|${op}|bsp`))} | ${cell(m, rb.inTris >= 9000)} | ${cell(by.get(`${c}|${op}|manifold-pos`))} | ${vol} |`);
}
