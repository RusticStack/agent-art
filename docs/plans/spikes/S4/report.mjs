// Markdown tables from results/*.jsonl.   node report.mjs > results/tables.md
// pass1.jsonl (+ pass1b.jsonl replaces/adds cases), pass2.jsonl = second process, for cross-process determinism.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('./results/', import.meta.url));
const read = (n) => (fs.existsSync(`${dir}${n}.jsonl`) ? fs.readFileSync(`${dir}${n}.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const key = (r) => `${r.case}|${r.method}`;
const all = new Map();
for (const r of [...read('pass1'), ...read('pass1b')]) all.set(key(r), r);
const pass2 = new Map(read('pass2').map((r) => [key(r), r]));
const order = ['column', 'column_static', 'arch', 'crate', 'hull_section', 'boxes', 'hull_fighter', 'hull_smooth', 'limb', 'hand_3k', 'hand_10k', 'fighter', 'hand_20k', 'gunship', 'hand_100k'];
const methods = ['inhouse', 'xatlas', 'xatlas_q', 'xatlas_bf', 'hybrid', 'hybrid_norot', 'hybrid_bf', 'xatlas_2048'];
const f = (v, d = 3) => (v === undefined || v === null ? '-' : Number(v).toFixed(d));
const rows = [];
rows.push('| case | tris | method | charts | atlas | fill | angle mean / p95 | area mean / p95 | verts out/in | ms (1st / 2nd) | RSS MB | det |');
rows.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const c of order) {
  for (const m of methods) {
    const r = all.get(`${c}|${m}`);
    if (!r) continue;
    if (!r.ok) { rows.push(`| ${c} | ${r.triangles ?? ''} | ${m} | ERROR | | | | | | | | ${String(r.error).split('\n')[0].slice(0, 60)} |`); continue; }
    const x = r.metrics, p2 = pass2.get(`${c}|${m}`);
    const det = r.deterministic_in_process ? (p2 ? (p2.hash === r.hash ? 'yes (x-proc)' : 'NO (x-proc)') : 'yes') : 'NO';
    const unc = r.uncapped || r.hybrid_source_uncapped ? '*' : '';
    const atl = `${x.atlas[0]}x${x.atlas[1]}${r.info?.atlasCount > 1 ? ` (${r.info.atlasCount} atlases stacked)` : ''}${unc}`;
    rows.push(`| ${c} | ${r.triangles} | ${m} | ${x.charts} | ${atl} | ${f(x.fill)} | ${f(x.stretch_angle.mean)} / ${f(x.stretch_angle.p95)} | ${f(x.stretch_area.mean)} / ${f(x.stretch_area.p95)} | ${x.vertices}/${x.vertices_in} | ${f(r.wall_first_ms, 0)} / ${f(r.wall_second_ms, 0)} | ${r.rss_mb_peak} | ${det} |`);
  }
}
console.log(rows.join('\n'));
console.log('\n`*` = the tool\'s real limits (20000 facets, 4096 islands, 2048 atlas) were lifted for this measurement; the shipped unwrap refuses this model.');
// extra: overflow / flipped / max stretch
console.log('\n| case | method | flipped tris | overlap texels | angle area-weighted mean / p99 / max | area area-weighted mean / p99 / max | tris >= 4 px2: angle mean / p95, area mean / p95 / max | tris stretched over 2x | min gap between charts | density achieved |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const c of order) for (const m of methods) {
  const r = all.get(`${c}|${m}`);
  if (!r?.ok) continue;
  const x = r.metrics;
  console.log(`| ${c} | ${m} | ${x.flipped} | ${x.overlap_texels} | ${f(x.stretch_angle.area_weighted_mean)} / ${f(x.stretch_angle.p99)} / ${f(x.stretch_angle.max, 2)} | ${f(x.stretch_area.area_weighted_mean)} / ${f(x.stretch_area.p99)} / ${f(x.stretch_area.max, 2)} | ${f(x.stretch_visible?.angle_mean)} / ${f(x.stretch_visible?.angle_p95)}, ${f(x.stretch_visible?.area_mean)} / ${f(x.stretch_visible?.area_p95)} / ${f(x.stretch_visible?.area_max, 2)} | ${(100 * (x.frac_stretch_over_2 ?? 0)).toFixed(1)} % | ${x.min_chart_gap_texels} | ${f(x.density)} |`);
}

// --summary: the compact table used in docs/plans/spikes/S4.md (in-house | xatlas | xatlas q | in-house charts + xatlas pack)
if (process.argv.includes('--summary')) {
  const label = { inhouse: 'in-house', xatlas: 'xatlas', xatlas_q: 'xatlas (q)', hybrid: 'in-house charts + xatlas pack' };
  console.log('\n\n## SUMMARY\n');
  console.log('| mesh | tris | method | charts | atlas (WxH) | fill | angle mean / p95 | area mean / p95 | tris >= 4 px2: area p95 / max | verts out / in | time ms (1st run) | det |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const c of order) for (const m of Object.keys(label)) {
    const r = all.get(`${c}|${m}`);
    if (!r) continue;
    if (!r.ok) { console.log(`| ${c} | ${r.triangles ?? ''} | ${label[m]} | failed | | | | | | | | |`); continue; }
    const x = r.metrics, p2 = pass2.get(`${c}|${m}`);
    const det = r.deterministic_in_process ? (p2 ? (p2.hash === r.hash ? 'yes' : 'NO') : 'yes (1 proc)') : 'NO';
    const unc = r.uncapped || r.hybrid_source_uncapped ? ' *' : '';
    console.log(`| ${c} | ${r.triangles} | ${label[m]} | ${x.charts} | ${x.atlas[0]}x${x.atlas[1]}${unc} | ${(x.fill * 100).toFixed(1)} % | ${f(x.stretch_angle.mean)} / ${f(x.stretch_angle.p95)} | ${f(x.stretch_area.mean)} / ${f(x.stretch_area.p95)} | ${f(x.stretch_visible.area_p95)} / ${f(x.stretch_visible.area_max, 2)} | ${x.vertices} / ${x.vertices_in} | ${f(r.wall_first_ms, 0)} | ${det} |`);
  }
}
