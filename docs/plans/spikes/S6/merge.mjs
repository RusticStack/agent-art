// Merge the results.jsonl files of several run directories into one table of medians (printed as TSV).
// Failed runs are kept as separate notes. Runs made with --stack are reported as <stage>+stack.
// usage: node merge.mjs <rootdir> <dir1,dir2,...> [skipSpec dir:stage ...]
import fs from 'node:fs';
import path from 'node:path';

const [root, dirsArg, ...skips] = process.argv.slice(2);
const rows = [];
for (const d of dirsArg.split(',')) {
  const f = path.join(root, d, 'results.jsonl');
  if (!fs.existsSync(f)) continue;
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const r = JSON.parse(l); r._dir = d;
    if (skips.includes(`${d}:${r.stage}`)) continue;
    if (!r.ok && /crashed \(exit 1/.test(r.error || '') && r.wall_s <= 0.2) continue; // startup crash from a script edit during the run
    if (r.stack_flag) r.stage += '+stack';
    rows.push(r);
  }
}
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const g = new Map();
for (const r of rows) { const k = `${r.family}\t${r.size}\t${r.stage}`; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
const sum = (r) => { const bits = []; if (r.refused) bits.push(`REFUSED ${r.refused_at}: ${r.refused.slice(0, 80)}`); if (r.steps && r.stage.startsWith('unwrap')) bits.push(JSON.stringify(r.steps)); if (r.atlas) bits.push(`atlas ${r.atlas} fill ${r.fill} facets ${r.facets} charts ${r.charts} texel ${r.texel}`); if (r.glb_mb) bits.push(`glb ${r.glb_mb} MB`); if (r.lod_triangles) bits.push(`-> ${r.lod_triangles} tris`); if (r.out_triangles) bits.push(`out ${r.out_triangles} tris ${JSON.stringify(r.bool?.ms ?? '')}`); if (r.retained_mb) bits.push(`retained ${r.retained_mb} MB, ${r.vertices} v`); if (r.vertices_out) bits.push(`weld ${r.vertices_in}->${r.vertices_out} v`); if (r.ao_texels) bits.push(`${r.ao_texels} ao texels ${JSON.stringify(r.ao?.size)} ${r.ao?.texel_px}px ${r.ao?.charts} charts`); return bits.join('; '); };
console.log('family\tsize\tstage\tn_ok\tmedian_ms\tmin\tmax\tmaxRSS_MB\ttriangles\tnotes');
for (const [k, rs] of g) {
  const ok = rs.filter((r) => r.ok && r.ms !== undefined && !r.refused);
  const ref = rs.filter((r) => r.ok && r.refused);
  const bad = rs.filter((r) => !r.ok);
  const [fam, size, stage] = k.split('\t');
  const base = ok[0] || ref[0] || rs[0];
  const ms = ok.length ? Math.round(median(ok.map((r) => r.ms))) : '';
  const rss = [...ok, ...ref].length ? Math.round(median([...ok, ...ref].map((r) => r.max_rss_mb))) : (bad[0]?.max_rss_mb ?? '');
  const note = [sum(base), bad.length ? `FAILED x${bad.length}: ${(bad[0].error || '').slice(0, 90)}` : '', ref.length && ok.length ? `(${ref.length} refused)` : ''].filter(Boolean).join('; ');
  console.log([fam, size, stage, ok.length || ref.length, ms, ok.length ? Math.round(Math.min(...ok.map((r) => r.ms))) : '', ok.length ? Math.round(Math.max(...ok.map((r) => r.ms))) : '', rss, base.triangles ?? base.input_triangles ?? '', note].join('\t'));
}
